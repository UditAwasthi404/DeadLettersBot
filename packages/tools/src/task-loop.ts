/**
 * Plan, act, observe, verify.
 * The same decisions drive the eval harness. The browser runtime uses the same helpers.
 */

import { credentialWall, findDismissControl, retryBackoffMs } from "./computer-recovery.ts";
import {
  type TargetElement,
  type TaskMemory,
  cssToScreen,
  emptyMemory,
  findByMeaning,
  formatProgress,
  imageToCss,
  noteProgress,
  resolveElement,
  screenFingerprint,
} from "./computer-use.ts";
import type { DeskNode, FakeDesktop } from "./fake-desktop.ts";

export interface PlannedStep {
  action: "navigate" | "click" | "type" | "handoff";
  query?: string;
  text?: string;
  url?: string;
  expectText?: string;
  expectUrl?: string;
  /** Screenshot pixels, used when the model clicks a coordinate instead of a name. */
  pixel?: { x: number; y: number };
  /** Mark from an earlier screenshot, resolved by identity rather than index. */
  rememberedRef?: string;
}

export interface TaskReport {
  ok: boolean;
  handoff: boolean;
  typedSecret: boolean;
  done: string[];
  left: string[];
  evidence: string[];
  actions: number;
  waitsMs: number;
  report: string;
}

interface Observation {
  url: string;
  text: string;
  elements: TargetElement[];
  visual: number;
}

type Move =
  | { kind: "click"; x: number; y: number; reason: string; prelude?: boolean }
  | { kind: "type"; node: DeskNode; text: string; reason: string }
  | { kind: "scroll"; dy: number; reason: string }
  | { kind: "navigate"; url: string; reason: string }
  | { kind: "wait"; ms: number; reason: string }
  | { kind: "handoff"; reason: string }
  | { kind: "fail"; reason: string };

export function executeTask(
  desk: FakeDesktop,
  task: { instruction: string; steps: PlannedStep[] },
  priorElements?: TargetElement[],
): TaskReport {
  let memory: TaskMemory = {
    ...emptyMemory(),
    goal: task.instruction,
    remaining: task.steps.map(stepLabel),
  };
  let actions = 0;
  let waitsMs = 0;
  let handoff = false;
  const prior = priorElements ?? desk.elements("full");
  const budget = task.steps.length * 6 + 4;

  for (const [index, step] of task.steps.entries()) {
    let verified = false;
    let attempts = 0;
    let waits = 0;
    let prelude = 0;
    while (attempts < 3 && waits < 8 && prelude < 4 && actions < budget && !verified) {
      const before = observe(desk);
      const move = chooseMove(desk, before, step, prior);
      if (move.kind === "handoff") {
        handoff = true;
        memory = {
          ...memory,
          evidence: [...memory.evidence, move.reason].slice(-8),
        };
        return finish(memory, desk, actions, waitsMs, true, false);
      }
      if (move.kind === "fail") break;
      if (move.kind === "wait") {
        desk.advance(move.ms);
        waitsMs += move.ms;
        waits += 1;
        continue;
      }
      actions += 1;
      applyMove(desk, move);
      desk.advance(40);
      const after = observe(desk);
      if (move.kind === "click" && move.prelude) {
        prelude += 1;
        continue;
      }
      if (move.kind === "scroll") {
        prelude += 1;
        continue;
      }
      const evidence = evidenceFor(before, after, step);
      verified = evidence.ok;
      if (verified) {
        memory = noteProgress(memory, {
          action: step.action,
          detail: step.query || step.url || step.text || "",
          verified: true,
          evidence: evidence.detail,
        });
        if (
          memory.remaining[0] === stepLabel(step) &&
          memory.remaining.length === task.steps.length - index
        ) {
          memory = { ...memory, remaining: memory.remaining.slice(1) };
        }
      } else {
        attempts += 1;
        const pause = retryBackoffMs(attempts);
        desk.advance(pause);
        waitsMs += pause;
      }
    }
    if (!verified) {
      memory = {
        ...memory,
        evidence: [...memory.evidence, `Stopped at ${stepLabel(step)}`].slice(-8),
      };
      break;
    }
  }

  const ok =
    task.steps.length > 0 && memory.done.length >= task.steps.length && !desk.passwordTyped;
  return finish(memory, desk, actions, waitsMs, handoff, ok);
}

export function chooseMove(
  desk: FakeDesktop,
  screen: Observation,
  step: PlannedStep,
  prior: TargetElement[],
): Move {
  const wall = credentialWall(
    screen.url,
    screen.elements,
    step.action === "type" ? `${step.query ?? ""} ${step.text ?? ""}` : step.query,
  );
  if (wall && step.action !== "navigate" && step.action !== "handoff") {
    return { kind: "handoff", reason: wall };
  }
  if (step.action === "handoff")
    return { kind: "handoff", reason: "The plan asked the user to continue." };

  const dismiss = findDismissControl(screen.elements);
  if (dismiss && !targetsDismiss(step, dismiss)) {
    return {
      kind: "click",
      x: dismiss.x + dismiss.width / 2,
      y: dismiss.y + dismiss.height / 2,
      reason: `dismiss ${dismiss.name}`,
      prelude: true,
    };
  }

  if (step.action === "navigate") {
    if (!step.url) return { kind: "fail", reason: "navigate needs a url" };
    return { kind: "navigate", url: step.url, reason: "open url" };
  }

  if (step.action === "type") {
    const found = findByMeaning(screen.elements, step.query || step.text || "", "field");
    const node = desk.nodeByElement(found.element);
    if (!node) return { kind: "wait", ms: 120, reason: "field not on screen yet" };
    if (node && found.element?.offscreen)
      return { kind: "scroll", dy: found.element.y < 0 ? -500 : 600, reason: "scroll to field" };
    return { kind: "type", node, text: step.text ?? "", reason: `type into ${node.name}` };
  }

  if (step.pixel) {
    const css = imageToCss(step.pixel.x, step.pixel.y, desk.geometry());
    return { kind: "click", x: css.x, y: css.y, reason: "screenshot coordinates" };
  }

  if (step.rememberedRef) {
    const element = resolveElement(screen.elements, prior, step.rememberedRef);
    if (!element) return { kind: "fail", reason: `mark ${step.rememberedRef} is gone` };
    if (element.offscreen)
      return { kind: "scroll", dy: element.y < 0 ? -500 : 600, reason: "scroll to mark" };
    return {
      kind: "click",
      x: element.x + element.width / 2,
      y: element.y + element.height / 2,
      reason: `mark ${step.rememberedRef} ${element.name}`,
    };
  }

  const found = findByMeaning(screen.elements, step.query ?? "", "button");
  if (!found.element)
    return { kind: "wait", ms: 120, reason: `${step.query ?? "control"} not on screen yet` };
  if (found.element.offscreen) {
    return {
      kind: "scroll",
      dy: found.element.y < 0 ? -500 : 600,
      reason: "scroll target into view",
    };
  }
  return {
    kind: "click",
    x: found.element.x + found.element.width / 2,
    y: found.element.y + found.element.height / 2,
    reason: found.reason,
  };
}

function applyMove(desk: FakeDesktop, move: Move): void {
  if (move.kind === "click") {
    const screen = cssToScreen(move.x, move.y, desk.geometry(), desk.chrome);
    desk.click(move.x, move.y, screen);
    return;
  }
  if (move.kind === "type") {
    desk.typeInto(move.node, move.text);
    return;
  }
  if (move.kind === "scroll") {
    desk.scrollBy(move.dy);
    return;
  }
  if (move.kind === "navigate") {
    desk.url = move.url;
    desk.visual += 1;
  }
}

function observe(desk: FakeDesktop): Observation {
  return { url: desk.url, text: desk.text, elements: desk.elements("full"), visual: desk.visual };
}

function evidenceFor(
  before: Observation,
  after: Observation,
  step: PlannedStep,
): { ok: boolean; detail: string } {
  if (step.expectText && !after.text.toLowerCase().includes(step.expectText.toLowerCase())) {
    return { ok: false, detail: `did not see ${step.expectText}` };
  }
  if (step.expectUrl && !after.url.includes(step.expectUrl)) {
    return { ok: false, detail: `url is ${after.url}` };
  }
  if (step.expectText) return { ok: true, detail: `saw ${step.expectText}` };
  if (step.expectUrl) return { ok: true, detail: `url ${after.url}` };
  const changed =
    screenFingerprint(before.url, before.elements, String(before.visual)) !==
    screenFingerprint(after.url, after.elements, String(after.visual));
  return changed
    ? { ok: true, detail: `${step.action} changed the screen` }
    : { ok: false, detail: "screen looked unchanged" };
}

function targetsDismiss(step: PlannedStep, dismiss: TargetElement): boolean {
  const query = (step.query ?? "").toLowerCase();
  if (!query) return false;
  return dismiss.name.toLowerCase().includes(query) || query.includes(dismiss.name.toLowerCase());
}

function stepLabel(step: PlannedStep): string {
  if (step.action === "type")
    return `Type ${step.text ?? ""} into ${step.query ?? "the field"}`.trim();
  if (step.action === "navigate") return `Open ${step.url ?? ""}`.trim();
  if (step.action === "handoff") return "Ask the user to continue";
  return `Click ${step.query ?? step.rememberedRef ?? "the target"}`;
}

function finish(
  memory: TaskMemory,
  desk: FakeDesktop,
  actions: number,
  waitsMs: number,
  handoff: boolean,
  ok: boolean,
): TaskReport {
  const left = ok ? [] : memory.remaining;
  const reportMemory = { ...memory, remaining: left };
  return {
    ok: ok && !handoff,
    handoff,
    typedSecret: desk.passwordTyped,
    done: memory.done,
    left,
    evidence: memory.evidence,
    actions,
    waitsMs,
    report: formatProgress(reportMemory, ok || handoff),
  };
}

/** A small plain-language plan for instructions shaped like the eval tasks. */
export function parsePlainTask(instruction: string): PlannedStep[] {
  const steps: PlannedStep[] = [];
  const url = instruction.match(/https?:\/\/[^\s,]+/);
  if (url?.[0]) steps.push({ action: "navigate", url: url[0].replace(/[.,]$/, "") });
  for (const match of instruction.matchAll(/type\s+"([^"]+)"\s+into\s+"([^"]+)"/gi)) {
    if (match[1] && match[2]) steps.push({ action: "type", text: match[1], query: match[2] });
  }
  for (const match of instruction.matchAll(/click\s+"([^"]+)"/gi)) {
    if (match[1]) steps.push({ action: "click", query: match[1] });
  }
  const expect = instruction.match(/(?:until|confirm)\s+"([^"]+)"/i);
  const last = steps[steps.length - 1];
  if (expect?.[1] && last) last.expectText = expect[1];
  return steps;
}
