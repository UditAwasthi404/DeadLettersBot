/**
 * Verified skill replay.
 *
 * Each replayed input is bound to the current observation and task revision,
 * aimed at one uniquely named control, and judged by the effect it produced.
 */

import {
  type CompiledSkill,
  type PolicyContext,
  type SkillObservation,
  type SkillReplayHost,
  type SkillReplayResult,
  type SkillStepResult,
  decideToolPolicy,
  substituteSkillParams,
} from "@agentos/tools";
import {
  type Args,
  type ControlObservation,
  type ControlSurface,
  type ControlTarget,
  appOf,
  asRecord,
  contains,
  controlAction,
  controlObservation,
  controlSurfaceOf,
  countOf,
  hostOf,
  inspectionCall,
  isControlInspection,
  isControlRead,
  sameObservationContent,
  sameSite,
  sameWindow,
  squash,
  str,
} from "./control-observation.ts";
import {
  type InterruptionState,
  type TurnDestination,
  hostResultInterruption,
  pendingInterruption,
} from "./decision-shadow.ts";
import { type HostCorrectionConstraints, rejectedHostAction } from "./host-corrections.ts";
import { controlDisconnected, controlWriteUncertain } from "./reconnect-guard.ts";

export type SkillStopKind =
  | "changed_target"
  | "unexpected_navigation"
  | "unmet_expectation"
  | "pending_confirmation"
  | "destination"
  | "interrupted";

export interface SkillStop {
  kind: SkillStopKind;
  reason: string;
}

export interface BoundSkillStep {
  tool: string;
  args: Args;
  observationId: string;
  revision: number;
  target?: string;
}

export type SkillBinding =
  | { kind: "bound"; step: BoundSkillStep }
  | { kind: "observe"; reason: string }
  | { kind: "refuse"; reason: string }
  | { kind: "stop"; stop: SkillStop };

const CACHED_FIELDS = ["x", "y", "toX", "toY", "mark", "ref", "windowId", "expectDigest", "again", "tabId", "tab"];
const TARGETED = new Set([
  "click",
  "double_click",
  "right_click",
  "type",
  "select",
  "select_option",
  "set_checked",
  "set_date",
  "set_time",
  "set_field",
  "hover",
  "upload",
  "download",
  "drag",
  "move",
]);
const NEEDS_TARGET = new Set(["click", "double_click", "right_click", "select", "select_option", "set_checked", "drag"]);
const STAYS_PUT = new Set(["scroll", "scroll_until", "hover", "move", "select", "select_option", "set_checked", "set_date", "set_time", "set_field", "fill_form"]);
const MOVES_WINDOW = new Set(["launch", "run", "focus", "navigate", "new_tab", "switch_tab", "close_tab"]);
const TYPING = new Set(["type", "set_field", "select", "select_option", "set_date", "set_time"]);

const CACHED_MARK = /\bmark\s*[:#=]?\s*(\d{1,3})\b/gi;
const CACHED_REF = /@(?:s[a-z0-9]+:)?[evd]\d+\b/gi;
const CACHED_POINT = /(?:\b(?:x\s*[=:]\s*)?(\d{1,4})\s*[,x]\s*(?:y\s*[=:]\s*)?(\d{1,4})\b)/gi;

export interface CachedTargets {
  marks: number[];
  refs: string[];
  points: Array<[number, number]>;
}

/** Coordinates, marks and refs written into a saved skill instruction. */
export function cachedSkillTargets(instruction: string): CachedTargets {
  const marks = [...instruction.matchAll(CACHED_MARK)].map((match) => Number(match[1]));
  const refs = [...instruction.matchAll(CACHED_REF)].map((match) => match[0].toLowerCase());
  const points: Array<[number, number]> = [];
  if (/\b(?:click|tap|press|at|point|coord|x\s*[=:])/i.test(instruction)) {
    for (const match of instruction.matchAll(CACHED_POINT)) {
      const around = instruction.slice(Math.max(0, (match.index ?? 0) - 12), match.index ?? 0);
      if (/\b(?:at|point|coords?|coordinates?|click|tap|press)\s*[:(]?\s*$/i.test(around) || /^x/i.test(match[0])) {
        points.push([Number(match[1]), Number(match[2])]);
      }
    }
  }
  return { marks, refs, points };
}

/** Remove saved coordinates, marks and refs from an instruction before it is replayed. */
export function withoutCachedTargets(instruction: string): string {
  let text = instruction.replace(CACHED_MARK, "the control").replace(CACHED_REF, "the control");
  for (const [x, y] of cachedSkillTargets(instruction).points) {
    text = text.replace(new RegExp(`\\(?\\s*(?:x\\s*[=:]\\s*)?${x}\\s*[,x]\\s*(?:y\\s*[=:]\\s*)?${y}\\s*\\)?`, "i"), "the control");
  }
  return text;
}

/** The effect a skill instruction says should follow. */
export function instructionExpectation(instruction: string): string {
  const match =
    instruction.match(/\b(?:expect|verify|confirm|check that|until)\s+(?:that\s+)?(?:you see\s+|it shows\s+)?["“]([^"”]{1,120})["”]/i) ??
    instruction.match(/\bexpect\s*[:=]\s*([^\n.;]{1,120})/i);
  return match?.[1]?.trim() ?? "";
}

export function isComputerSkillStep(instruction: string): boolean {
  return (
    /\b(?:click|double[-_ ]click|right[-_ ]click|tap|scroll|navigate|launch|drag|HostComputer)\b/i.test(instruction) ||
    /(?:^|[.;]\s*|\bthen\s+|\band\s+)(?:type|press)\s+(?!of\b)\S/i.test(instruction.trim()) ||
    /\bopen\s+https?:\/\//i.test(instruction)
  );
}

/** Refuse computer input that the turn's destination does not allow. */
export function destinationRefusal(destination: TurnDestination, tool: string): string | null {
  const surface = controlSurfaceOf(tool);
  const local = tool === "RequestLocalExec";
  const handoff = tool === "SecureHandoff";
  if (!surface && !local && !handoff) return null;
  if (destination.kind === "chat" && destination.source === "explicit") {
    return "This is a chat turn. Computer control is off for this destination.";
  }
  if ((surface === "host" || local) && !destination.hostComputerAllowed) {
    return "This turn's destination does not allow controlling this PC.";
  }
  if ((surface === "vm" || handoff) && destination.hostSurface === "host") {
    return "This turn's destination is this PC. The VM browser is off for this turn.";
  }
  return null;
}

function stop(kind: SkillStopKind, reason: string): SkillBinding {
  return { kind: "stop", stop: { kind, reason } };
}

function label(value: string): string {
  return squash(value).replace(/[.:…]+$/, "");
}

const INTERACTIVE_ROLE =
  /^(?:button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|tab|menuitem\w*|option|listbox|spinbutton|treeitem)$/i;

export function uniqueTarget(
  view: ControlObservation,
  name: string,
  role = "",
): { target: ControlTarget } | { error: string } {
  const wanted = label(name);
  let matches = view.controls.filter((control) => label(control.name) === wanted);
  if (matches.length > 1 && view.surface === "vm" && !role) {
    const interactive = matches.filter((control) => INTERACTIVE_ROLE.test(control.role ?? ""));
    if (interactive.length) matches = interactive;
  }
  if (matches.length > 1 && role) {
    const byRole = matches.filter((control) => label(control.role ?? "") === label(role));
    if (byRole.length) matches = byRole;
  }
  if (matches.length === 1 && matches[0]) {
    if (/\bdisabled\b/i.test(matches[0].states ?? "")) return { error: `"${name}" is disabled.` };
    return { target: matches[0] };
  }
  if (matches.length > 1) return { error: `${matches.length} controls are named "${name}".` };
  return { error: `"${name}" is not on the current screen.` };
}

function refKey(ref: string): string {
  const value = ref.trim().toLowerCase();
  const qualified = /^@s[a-z0-9]+:(e\d+)$/.exec(value);
  if (qualified) return `@${qualified[1]}`;
  if (/^e\d+$/.test(value)) return `@${value}`;
  if (/^\d+$/.test(value)) return `@e${value}`;
  return value;
}

function controlByHandle(view: ControlObservation, args: Args): ControlTarget | undefined {
  const mark = typeof args.mark === "number" ? args.mark : Number(args.mark);
  if (view.surface === "host") {
    return Number.isFinite(mark) ? view.controls.find((control) => control.mark === mark) : undefined;
  }
  const ref = str(args.ref) || (Number.isFinite(mark) && args.mark !== undefined ? `@e${mark}` : "");
  if (!ref) return undefined;
  const key = refKey(ref);
  return view.controls.find((control) => control.ref && refKey(control.ref) === key);
}

function stripCached(args: Args): Args {
  const next = { ...args };
  for (const field of CACHED_FIELDS) delete next[field];
  return next;
}

function pinWindow(view: ControlObservation, args: Args): Args {
  if (view.surface !== "host" || !view.window.trim() || view.window.trim().length > 200) return args;
  return { ...args, expectWindow: view.window.trim() };
}

function attach(view: ControlObservation, args: Args, target: ControlTarget): Args {
  if (view.surface === "host") {
    const { query: _query, ...rest } = args;
    return pinWindow(view, {
      ...rest,
      element: target.name.slice(0, 200),
      ...(target.mark !== undefined && target.mark >= 1 && target.mark <= 120 ? { mark: target.mark } : {}),
    });
  }
  const snapshot = view.id.split(":")[0] ?? "";
  const ref = target.ref && /^s[a-z0-9]+$/i.test(snapshot) && /^@e\d+$/.test(target.ref)
    ? `@${snapshot}:${target.ref.slice(1)}`
    : target.ref;
  return { ...args, query: target.name.slice(0, 200), ...(ref ? { ref } : {}) };
}

/**
 * Bind one proposed input to the current observation.
 * `stored` marks a step saved in a skill, whose handles are never reused.
 */
export function bindSkillStep(input: {
  tool: string;
  args: Args;
  view: ControlObservation | null;
  revision: number;
  decisionRevision: number;
  observedId?: string;
  stored?: boolean;
  targetName?: string;
  role?: string;
  cached?: CachedTargets;
  corrections?: HostCorrectionConstraints;
  interruption?: InterruptionState;
  windows?: ReadonlyArray<{ id: string; title: string }>;
}): SkillBinding {
  const { tool, args, view } = input;
  const surface = controlSurfaceOf(tool);
  if (!surface) return { kind: "refuse", reason: `${tool} does not control a screen.` };
  const interruption = pendingInterruption(
    { ...input.interruption, decisionRevision: input.decisionRevision, taskRevision: input.revision },
    surface === "host" ? args : isControlRead(tool, args) ? { action: "screenshot" } : args,
  );
  if (interruption) {
    return interruption.kind === "stale_revision" || interruption.kind === "correction" || interruption.kind === "uncertain_write"
      ? { kind: "observe", reason: interruption.reason }
      : stop("interrupted", interruption.reason);
  }
  const action = controlAction(tool, args);
  if (action === "batch" || (Array.isArray(args.actions) && args.actions.length)) {
    return { kind: "refuse", reason: "Replay one action at a time and verify its result." };
  }
  if (action === "replay" || action === "evaluate" || action === "vault_fill" || action === "desktop") {
    return stop("changed_target", `${action} cannot be verified during a skill replay.`);
  }
  if (action === "dialog" || args.allowSubmitMismatch === true) {
    return stop("pending_confirmation", "This action needs confirmation before it can run.");
  }
  const rejected = rejectedHostAction(args, input.corrections?.rejected ?? []);
  if (rejected) return stop("changed_target", rejected);
  if (!view || view.surface !== surface || view.revision !== input.revision) {
    return { kind: "observe", reason: "A current observation is needed before this skill step." };
  }
  if (input.observedId !== undefined && input.observedId !== view.id) {
    return { kind: "observe", reason: "This skill step was chosen against an older observation." };
  }
  const bound = (next: Args, target?: string): SkillBinding => ({
    kind: "bound",
    step: { tool, args: next, observationId: view.id, revision: input.revision, ...(target ? { target } : {}) },
  });
  if (isControlRead(tool, args)) return bound(args);

  const expectWindow = str(args.expectWindow);
  if (expectWindow && view.window && !sameWindow(expectWindow, view.window) && !contains(view.window, expectWindow)) {
    return stop("changed_target", `Expected "${expectWindow}" but "${view.window}" is in front.`);
  }
  const expectElement = str(args.expectElement);
  if (expectElement && !view.controls.some((control) => label(control.name) === label(expectElement))) {
    return stop("changed_target", `Expected control "${expectElement}" is not on the current screen.`);
  }

  const clean = stripCached(args);
  const query = str(args.query).trim();
  const queryHandle = /^@?(?:s[a-z0-9]+:)?[evd]\d+$/i.test(query);
  if (queryHandle) delete clean.query;
  const named = input.targetName || str(args.element) || (surface === "vm" && !queryHandle ? query : "") ||
    (surface === "host" && TARGETED.has(action) && !queryHandle ? query : "");
  const handle = args.mark !== undefined || Boolean(str(args.ref)) || queryHandle;
  const point = args.x !== undefined || args.y !== undefined || args.toX !== undefined || args.toY !== undefined;

  if (action === "focus" && surface === "host") {
    const listed = input.windows ?? [];
    const window = input.targetName || str(args.target) || str(args.element) || str(args.query);
    const live = !input.stored && listed.find((item) => item.id === str(args.windowId));
    const matches = live ? [live] : window ? listed.filter((item) => contains(item.title, window)) : [];
    const chosen = matches.length === 1 ? matches[0] : undefined;
    if (!chosen && !input.stored && !listed.length) {
      return { kind: "refuse", reason: "List the windows first, then focus one of them." };
    }
    if (!chosen) {
      return stop("changed_target", "Focus needs one window from the current window list.");
    }
    return bound({ ...clean, windowId: chosen.id }, chosen.title);
  }
  if (action === "switch_tab" || action === "close_tab") {
    if (input.stored) return stop("changed_target", "A saved tab ID cannot be reused.");
    return bound(args);
  }
  if ((tool === "BrowserClick" || tool === "BrowserType")) {
    return stop("changed_target", `Use Computer for ${action} during a skill replay.`);
  }
  if (action === "drag") {
    return stop("changed_target", "A drag depends on saved coordinates and cannot be replayed safely.");
  }
  if (!TARGETED.has(action) && !(action === "focus" && surface === "vm") && !(action === "scroll" && named)) {
    return bound(MOVES_WINDOW.has(action) ? clean : pinWindow(view, clean));
  }
  if (action === "set_checked" && !named && Array.isArray(args.values) && args.values.length) {
    for (const value of args.values) {
      const found = uniqueTarget(view, str(value));
      if ("error" in found) return stop("changed_target", found.error);
    }
    return bound(clean);
  }

  let name = named;
  if (!name && handle && !input.stored) {
    const cached = input.cached;
    const mark = Number(args.mark);
    const rawRef = str(args.ref) || (queryHandle ? (query.startsWith("@") ? query : `@${query}`) : "");
    const ref = rawRef.toLowerCase();
    const cachedRef = cached?.refs.some((item) => refKey(item) === refKey(ref || (Number.isFinite(mark) ? `@e${mark}` : "")));
    if ((cached?.marks.includes(mark) ?? false) || (surface === "vm" && cachedRef)) {
      return stop("changed_target", "That mark was saved with the skill and cannot be reused.");
    }
    const qualified = /^@(s[a-z0-9]+):/i.exec(rawRef);
    if (qualified && !view.id.startsWith(`${qualified[1]}:`)) {
      return stop("changed_target", "That ref belongs to an older snapshot.");
    }
    const current = controlByHandle(view, rawRef ? { ...args, ref: rawRef } : args);
    if (!current) return stop("changed_target", "That mark is not on the current screen.");
    if (!current.name.trim() || label(current.name) === "icon") {
      return stop("changed_target", "That control has no name to verify.");
    }
    name = current.name;
  }
  if (!name) {
    if (handle || point || NEEDS_TARGET.has(action)) {
      return stop(
        "changed_target",
        "This skill step only has a saved coordinate or mark. Name the control to use.",
      );
    }
    return bound(pinWindow(view, clean));
  }
  if (!view.complete) return { kind: "observe", reason: "A full view of the controls is needed before choosing one." };
  const found = uniqueTarget(view, name, input.role || str(args.role));
  if ("error" in found) return stop("changed_target", found.error);
  const next = attach(view, clean, found.target);
  const rejectedTarget = rejectedHostAction(next, input.corrections?.rejected ?? []);
  if (rejectedTarget) return stop("changed_target", rejectedTarget);
  if (tool !== "HostComputer" && tool !== "Computer") {
    return stop("changed_target", `Use Computer for ${action} during a skill replay.`);
  }
  return bound(next, found.target.name);
}

export function pendingConfirmation(result: unknown): string | null {
  const row = asRecord(result);
  if (!row) return null;
  if (row.needsConfirmation === true) return str(row.summary) || "This action needs confirmation.";
  const dialog = asRecord(row.pendingDialog);
  if (dialog) return `A ${str(dialog.type) || "confirm"} dialog is waiting${str(dialog.message) ? `: ${str(dialog.message)}` : "."}`;
  if (/DIALOG_PENDING/.test(str(row.error))) return "A dialog is waiting for confirmation.";
  if (/^submit blocked/i.test(str(row.error))) return str(row.error);
  if (row.askUser === true || row.pausedForUser === true) return str(row.message) || "This step needs the user.";
  if (row.approvalRequired === true || row.needsApproval === true) return "This action needs approval.";
  return null;
}

function unexpectedNavigation(
  step: BoundSkillStep,
  before: ControlObservation,
  after: ControlObservation,
  instruction: string,
  row: Args,
): string | null {
  const action = controlAction(step.tool, step.args);
  const context = `${instruction} ${step.target ?? ""} ${str(step.args.expect)} ${str(step.args.text)}`;
  const stays = STAYS_PUT.has(action) || (action === "type" && step.args.submit !== true && !str(step.args.key));
  if (before.surface === "vm") {
    const change = str(row.changeObservation);
    const moved = (before.url && after.url && before.url !== after.url) || /^url→/.test(change);
    if (action === "navigate" || action === "new_tab") {
      const wanted = str(step.args.url);
      if (wanted && after.url && !sameSite(wanted, after.url) && !contains(context, hostOf(after.url))) {
        return `Opened ${hostOf(after.url)} instead of ${hostOf(wanted)}.`;
      }
      return null;
    }
    if (!moved || MOVES_WINDOW.has(action)) return null;
    if (stays) return `The page changed during ${action}.`;
    if (before.url && after.url && !sameSite(before.url, after.url)) {
      const site = hostOf(after.url).split(".")[0] ?? "";
      if (!site || !contains(context, site)) return `The page left ${hostOf(before.url)} for ${hostOf(after.url)}.`;
    }
    return null;
  }
  if (/left the browser/i.test(str(row.summary))) return "The click left the browser.";
  if (!before.window || !after.window || sameWindow(before.window, after.window) || MOVES_WINDOW.has(action)) {
    return null;
  }
  if (stays) return `The active window changed to "${after.window}" during ${action}.`;
  const app = appOf(after.window);
  if (app && app !== appOf(before.window) && !contains(context, app)) {
    return `The active window changed to "${after.window}".`;
  }
  return null;
}

/** Judge whether the intended effect of a bound step is visible afterwards. */
export function verifySkillEffect(input: {
  step: BoundSkillStep;
  before: ControlObservation;
  after: ControlObservation;
  result: unknown;
  instruction?: string;
}): SkillStop | null {
  const { step, before, after } = input;
  const row = asRecord(input.result) ?? {};
  const instruction = input.instruction ?? "";
  const action = controlAction(step.tool, step.args);
  const confirmation = pendingConfirmation(row);
  if (confirmation) return { kind: "pending_confirmation", reason: confirmation };
  const navigation = unexpectedNavigation(step, before, after, instruction, row);
  if (navigation) return { kind: "unexpected_navigation", reason: navigation };
  const unmet = (reason: string): SkillStop => ({ kind: "unmet_expectation", reason });
  const seen = `${after.text}\n${after.window}\n${after.url}\n${str(row.output)}`;
  const expect = str(step.args.expect) || str(step.args.recordId) || instructionExpectation(instruction);
  const effect = asRecord(row.observedEffect);
  const confirmedExpect = row.verified === true && /^saw /i.test(str(row.expectation));
  if (expect && !contains(seen, expect) && !confirmedExpect) return unmet(`"${expect}" did not appear after ${action}.`);
  if (row.verified === false) return unmet(`${action} was not verified${str(row.expectation) ? `: ${str(row.expectation)}` : "."}`);
  if (effect?.status === "unexpected") return unmet(str(effect.detail) || `${action} had an unexpected effect.`);
  if (row.reboundFromStale === true) return { kind: "changed_target", reason: "The target changed while the skill step ran." };
  const strict = /(?:^|\s)Verified: /.test(str(row.summary)) || /now reads "[^"]+", so the click worked/.test(str(row.summary));
  const changed = !sameObservationContent(before, after);

  if (TYPING.has(action)) {
    const text = str(step.args.text) || str(step.args.value);
    if (strict || expect) return null;
    if (text.trim()) {
      const field = step.target ? after.controls.find((control) => label(control.name) === label(step.target ?? "")) : undefined;
      if (field?.value !== undefined && contains(field.value, text.trim().slice(0, 100))) return null;
      if (before.surface === "vm" && row.verified === true && row.taskCompleted === true) return null;
      if (countOf(after.text, text) > countOf(before.text, text)) return null;
      if (step.args.submit === true && changed) return null;
      return unmet(`"${text.slice(0, 80)}" is not visible after ${action}.`);
    }
  }
  if (action === "navigate" || action === "new_tab") {
    const wanted = str(step.args.url);
    if (!after.url && row.verified === true && changed) return null;
    if (!after.url || after.url === "about:blank") return unmet("The page did not open.");
    if (wanted && !sameSite(wanted, after.url) && !expect) return unmet(`The page is at ${after.url}.`);
    return null;
  }
  if (action === "launch" || (action === "focus" && before.surface === "host")) {
    const wanted = str(step.args.target) || str(step.args.element) || step.target || "";
    const words = squash(wanted).split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && word !== "exe");
    if (words.some((word) => contains(after.window, word))) return null;
    if (action === "launch" && after.window && !sameWindow(before.window, after.window) && row.verified === true) return null;
    return unmet(`"${wanted}" is not the active window.`);
  }
  if (action === "run") {
    if (expect) return null;
    if (row.verified === true && (str(row.output).trim() || changed)) return null;
    return unmet("The command produced no observable result.");
  }
  if (action === "set_checked" || action === "fill_form" || action === "upload" || action === "download" || action === "print_pdf") {
    if (row.verified === true || strict || changed || expect) return null;
    return unmet(`${action} produced no observable result.`);
  }
  if (expect || strict) return null;
  if (action === "focus" && before.surface === "vm" && row.ok === true && row.verified === true) return null;
  if (row.unchanged === true || row.changed === false || !changed) return unmet(`${action} ran but nothing on screen changed.`);
  return null;
}

function failureStop(row: Args): SkillStop {
  const error = str(row.error) || str(row.message) || str(row.summary) || "The skill step failed.";
  if (
    row.stale === true ||
    row.failureClass === "stale_ref" ||
    row.failureClass === "ambiguous_target" ||
    row.failureClass === "occluded" ||
    /STALE_REF|AMBIGUOUS|MOVED_TARGET|OCCLUDED|belongs to observation|precondition failed|no control|not found|is "[^"]*"\. Pass element/i.test(error)
  ) {
    return { kind: "changed_target", reason: error };
  }
  return { kind: "unmet_expectation", reason: error };
}

interface PendingEffect {
  step: BoundSkillStep;
  before: ControlObservation;
  result: Args;
  instruction: string;
  index: number;
}

/** Runner-side guard for a skill executed one tool call at a time. */
export class SkillReplayGuard {
  revision: number;
  corrections: HostCorrectionConstraints;
  private readonly views = new Map<ControlSurface, ControlObservation>();
  private pending: PendingEffect | null = null;
  private wanted: ControlSurface | null = null;
  private inspections = 0;
  private sequence = 0;
  private stopped: SkillStop | null = null;
  private readonly verified = new Map<number, number>();
  private readonly attempted = new Set<number>();
  private readonly cached: CachedTargets[];
  private windows: Array<{ id: string; title: string }> = [];
  private lastBound: BoundSkillStep | null = null;

  constructor(
    private readonly input: {
      steps: ReadonlyArray<{ instruction: string }>;
      destination: TurnDestination;
      revision?: number;
      corrections?: HostCorrectionConstraints;
    },
  ) {
    this.revision = input.revision ?? 1;
    this.corrections = input.corrections ?? { rejected: [], note: "" };
    this.cached = input.steps.map((step) => cachedSkillTargets(step.instruction));
  }

  get stop(): SkillStop | null {
    return this.stopped;
  }

  view(surface: ControlSurface): ControlObservation | null {
    return this.views.get(surface) ?? null;
  }

  halt(kind: SkillStopKind, reason: string): SkillStop {
    this.stopped ??= { kind, reason };
    this.pending = null;
    return this.stopped;
  }

  correct(revision: number, corrections: HostCorrectionConstraints): void {
    this.revision = revision;
    this.corrections = corrections;
    this.invalidate();
  }

  /** Drop observations after a correction, takeover or disconnect. */
  invalidate(): void {
    const surfaces = [...this.views.keys()];
    this.views.clear();
    this.windows = [];
    this.lastBound = null;
    if (this.pending) {
      this.wanted = this.pending.before.surface;
    } else if (surfaces[0]) {
      this.wanted = surfaces[0];
    }
    this.inspections = 0;
  }

  /** The inspection the runner should run before asking for another action. */
  nextInspection(): { name: string; args: Args } | null {
    if (this.stopped) return null;
    const surface = this.pending?.before.surface ?? this.wanted;
    if (!surface) return null;
    if (this.inspections >= 2) {
      this.halt("unmet_expectation", "The screen could not be read to verify this skill step.");
      return null;
    }
    this.inspections += 1;
    return inspectionCall(surface);
  }

  /** Check and bind a proposed control call. */
  bind(input: {
    tool: string;
    args: Args;
    index: number;
    decisionRevision: number;
    observedId?: string;
    interruption?: InterruptionState;
  }): SkillBinding {
    if (this.stopped) return { kind: "stop", stop: this.stopped };
    const refusal = destinationRefusal(this.input.destination, input.tool);
    if (refusal) return { kind: "stop", stop: this.halt("destination", refusal) };
    const surface = controlSurfaceOf(input.tool);
    if (!surface) return { kind: "refuse", reason: `${input.tool} does not control a screen.` };
    if (isControlRead(input.tool, input.args)) {
      if (this.pending && !isControlInspection(input.tool, input.args)) {
        return { kind: "observe", reason: "Verify the previous skill action first." };
      }
      return {
        kind: "bound",
        step: { tool: input.tool, args: input.args, observationId: this.view(surface)?.id ?? "", revision: this.revision },
      };
    }
    if (this.pending) {
      if (this.inspections >= 2) {
        return { kind: "stop", stop: this.halt("unmet_expectation", "The screen could not be read to verify this skill step.") };
      }
      this.inspections += 1;
      return { kind: "observe", reason: "Verify the previous skill action first." };
    }
    const binding = bindSkillStep({
      tool: input.tool,
      args: input.args,
      view: this.view(surface),
      revision: this.revision,
      decisionRevision: input.decisionRevision,
      observedId: input.observedId,
      cached: this.cached[input.index],
      corrections: this.corrections,
      interruption: input.interruption,
      windows: this.windows,
    });
    this.lastBound = binding.kind === "bound" ? binding.step : null;
    if (binding.kind === "bound") this.inspections = 0;
    if (binding.kind === "observe") {
      if (this.inspections >= 2) {
        return { kind: "stop", stop: this.halt("unmet_expectation", "The screen could not be read to verify this skill step.") };
      }
      this.inspections += 1;
      this.wanted = surface;
    }
    if (binding.kind === "stop") this.halt(binding.stop.kind, binding.stop.reason);
    return binding;
  }

  /** Record the result of a dispatched control call. */
  record(input: { tool: string; args: Args; result: unknown; index: number; imagePresent?: boolean }): SkillStop | null {
    const surface = controlSurfaceOf(input.tool);
    if (!surface || this.stopped) return this.stopped;
    const row = asRecord(input.result) ?? { ok: false, error: "Empty result." };
    if (row.refused === true && row.interruption) return null;
    const read = isControlRead(input.tool, input.args);
    if (controlDisconnected(input.tool, row) || controlWriteUncertain(input.tool, input.args, row)) {
      if (!read && row.inputIssued !== false) {
        const before = this.view(surface);
        const target = this.lastBound?.target || str(input.args.element) || str(input.args.query);
        if (before) {
          this.attempted.add(input.index);
          this.pending = {
            step: {
              tool: input.tool,
              args: input.args,
              observationId: before.id,
              revision: this.revision,
              ...(target ? { target } : {}),
            },
            before,
            result: { ok: true },
            instruction: this.instruction(input.index),
            index: input.index,
          };
        }
      }
      this.invalidate();
      return null;
    }
    const interruption = surface === "host" ? hostResultInterruption(row) : null;
    if (interruption === "stop") return this.halt("interrupted", "Host control was stopped.");
    if (interruption === "sensitive_field") {
      return this.halt("pending_confirmation", "A sensitive field needs the user.");
    }
    if (interruption === "takeover") {
      this.invalidate();
      return null;
    }
    const confirmation = pendingConfirmation(row);
    if (confirmation) return this.halt("pending_confirmation", confirmation);
    if (Array.isArray(row.windows)) {
      this.windows = row.windows.flatMap((item) => {
        const entry = asRecord(item);
        return entry && str(entry.id) ? [{ id: str(entry.id), title: str(entry.title) }] : [];
      });
    }
    const failed = row.ok === false || Boolean(str(row.error).trim());
    if (!read && failed) {
      const failure = failureStop(row);
      return this.halt(failure.kind, failure.reason);
    }
    this.sequence += 1;
    const previous = this.view(surface);
    const view = controlObservation(input.tool, row, {
      revision: this.revision,
      fallbackId: `skill-${this.sequence}`,
      imagePresent: input.imagePresent,
      previous,
    });
    const usable = Boolean(view?.complete) ||
      Boolean(view && isControlInspection(input.tool, input.args) && !view.controls.length && row.outlineMode !== "diff");
    if (read) {
      if (!usable || !view) return null;
      this.views.set(surface, view);
      this.wanted = null;
      if (view.complete) this.inspections = 0;
      if (this.pending && this.pending.before.surface === surface && isControlInspection(input.tool, input.args)) {
        return this.settle(this.pending, view);
      }
      return null;
    }
    this.attempted.add(input.index);
    if (!previous) return this.halt("changed_target", "The skill step ran without a current observation.");
    const target = this.lastBound?.target || str(input.args.element) || str(input.args.query);
    this.lastBound = null;
    const effect: PendingEffect = {
      step: {
        tool: input.tool,
        args: input.args,
        observationId: previous.id,
        revision: this.revision,
        ...(target ? { target } : {}),
      },
      before: previous,
      result: row,
      instruction: this.instruction(input.index),
      index: input.index,
    };
    const partial: ControlObservation = view ?? {
      ...previous,
      window: str(row.frontWindow) || str(row.title) || previous.window,
      url: str(row.url) || previous.url,
    };
    const navigation = unexpectedNavigation(effect.step, previous, partial, effect.instruction, row);
    if (navigation) return this.halt("unexpected_navigation", navigation);
    if (row.verified === false) {
      return this.halt("unmet_expectation", `${controlAction(input.tool, input.args)} was not verified.`);
    }
    if (usable && view && view.id !== previous.id) {
      this.views.set(surface, view);
      return this.settle(effect, view);
    }
    this.views.delete(surface);
    this.pending = effect;
    this.inspections = 0;
    return null;
  }

  private settle(effect: PendingEffect, after: ControlObservation): SkillStop | null {
    this.pending = null;
    this.inspections = 0;
    const verdict = verifySkillEffect({ ...effect, after });
    if (verdict) return this.halt(verdict.kind, verdict.reason);
    this.verified.set(effect.index, (this.verified.get(effect.index) ?? 0) + 1);
    return null;
  }

  private instruction(index: number): string {
    return this.input.steps[index]?.instruction ?? "";
  }

  /** A restored checkpoint already carried a verified action for this step. */
  restoreVerified(index: number): void {
    this.attempted.add(index);
    this.verified.set(index, 1);
  }

  /** Whether CompleteSkillStep may advance. */
  completion(index: number): string | null {
    if (this.stopped) return this.stopped.reason;
    if (this.pending) return "The last skill action has not been verified yet.";
    const instruction = this.instruction(index);
    const computerTurn = this.input.destination.kind !== "chat" || this.attempted.has(index);
    if (computerTurn && isComputerSkillStep(instruction) && !this.verified.get(index)) {
      return `Skill step ${index + 1} has no verified on-screen result.`;
    }
    return null;
  }
}

export interface VerifiedSkillObservation extends SkillObservation {
  observationId?: string;
  controls?: Array<{ name: string; role?: string; isPassword?: boolean; mark?: number; ref?: string; value?: string }>;
  raw?: Args;
}

export interface VerifiedSkillHost extends SkillReplayHost {
  observe(): Promise<VerifiedSkillObservation> | VerifiedSkillObservation;
  execute(
    args: Args,
    observation: VerifiedSkillObservation,
    binding?: { observationId: string; revision: number },
  ): Promise<SkillStepResult & { raw?: Args }> | (SkillStepResult & { raw?: Args });
  revision?(): number;
  interruption?(): InterruptionState;
}

export interface VerifiedSkillResult extends SkillReplayResult {
  stop?: SkillStop;
  steps: BoundSkillStep[];
}

function fromSkillObservation(
  observation: VerifiedSkillObservation,
  surface: ControlSurface,
  revision: number,
  fallbackId: string,
): ControlObservation {
  const tool = surface === "host" ? "HostComputer" : "Computer";
  if (observation.raw) {
    const view = controlObservation(tool, observation.raw, { revision, fallbackId });
    if (view) return view;
  }
  const controls = (observation.controls ?? []).map((control) => ({
    name: control.name,
    ...(control.role ? { role: control.role } : {}),
    ...(control.mark !== undefined ? { mark: control.mark } : {}),
    ...(control.ref ? { ref: control.ref } : {}),
    ...(control.value !== undefined ? { value: control.value } : {}),
  }));
  return {
    id: observation.observationId || fallbackId,
    surface,
    revision,
    window: observation.windowTitle ?? "",
    url: observation.url ?? "",
    text: [observation.screenText ?? "", ...controls.map((control) => `${control.name} ${control.value ?? ""}`)].join("\n"),
    controls,
    complete: true,
    image: false,
  };
}

const STATUS: Record<SkillStopKind, SkillReplayResult["status"]> = {
  changed_target: "drift",
  unexpected_navigation: "drift",
  unmet_expectation: "error",
  pending_confirmation: "paused",
  destination: "denied",
  interrupted: "paused",
};

/** Replay a compiled skill, verifying each step's effect before the next. */
export async function replayVerifiedSkill(
  skill: CompiledSkill,
  params: Record<string, string>,
  host: VerifiedSkillHost,
  options: {
    policy?: PolicyContext;
    destination?: TurnDestination;
    revision?: number;
    corrections?: HostCorrectionConstraints;
    surface?: ControlSurface;
  } = {},
): Promise<VerifiedSkillResult> {
  const steps: BoundSkillStep[] = [];
  let completed = 0;
  const end = (failure: SkillStop, policyReason?: string): VerifiedSkillResult => ({
    ok: false,
    status: STATUS[failure.kind],
    completed,
    error: failure.reason,
    ...(policyReason ? { policyReason } : {}),
    stop: failure,
    steps,
  });
  let bound: CompiledSkill;
  try {
    bound = substituteSkillParams(skill, params);
  } catch (err) {
    return { ok: false, status: "error", completed: 0, error: err instanceof Error ? err.message : String(err), steps };
  }
  const surface = options.surface ?? (options.destination?.kind === "vm" ? "vm" : "host");
  const tool = surface === "host" ? "HostComputer" : "Computer";
  if (options.destination) {
    const refusal = destinationRefusal(options.destination, tool);
    if (refusal) return end({ kind: "destination", reason: refusal });
  }
  const revision = options.revision ?? host.revision?.() ?? 1;
  let sequence = 0;
  for (const step of bound.steps) {
    const observed = await host.observe();
    if (observed.raw && (controlDisconnected(tool, observed.raw) || observed.raw.ok === false)) {
      return end({ kind: "interrupted", reason: str(observed.raw.error) || "The screen could not be read." });
    }
    const current = host.revision?.() ?? revision;
    if (current !== revision) return end({ kind: "interrupted", reason: "The task changed during the skill replay." });
    sequence += 1;
    const before = fromSkillObservation(observed, surface, revision, `replay-${sequence}`);
    const waiting = pendingConfirmation(observed.raw);
    if (waiting) return end({ kind: "pending_confirmation", reason: waiting });
    const args: Args = { ...step.args, action: step.action };
    const targetName = str(args.element) || step.selector.uia || (surface === "vm" ? str(args.query) : "");
    const binding = bindSkillStep({
      tool,
      args,
      view: before,
      revision,
      decisionRevision: revision,
      stored: true,
      targetName: TARGETED.has(controlAction(tool, args)) || (surface === "host" && step.action === "focus") ? targetName : "",
      role: step.selector.role,
      corrections: options.corrections,
      interruption: host.interruption?.(),
    });
    if (binding.kind !== "bound") {
      return end(binding.kind === "stop" ? binding.stop : { kind: "changed_target", reason: binding.reason });
    }
    const target = (observed.controls ?? []).find((control) => binding.step.target && label(control.name) === label(binding.step.target));
    const decision = decideToolPolicy(
      tool,
      binding.step.args,
      {
        windowTitle: observed.windowTitle,
        url: observed.url,
        domain: observed.domain,
        elementName: binding.step.target ?? step.selector.uia,
        elementRole: target?.role ?? step.selector.role,
        isPassword: target?.isPassword === true,
        text: typeof args.text === "string" ? args.text : undefined,
      },
      options.policy ?? {},
    );
    if (decision.decision === "deny") return { ...end({ kind: "destination", reason: decision.reason }, decision.reason), status: "denied" };
    if (decision.decision === "pause" || decision.decision === "confirm" || step.approvalRequired) {
      return end({ kind: "pending_confirmation", reason: decision.reason || "This skill step needs approval." }, decision.reason);
    }
    if ((host.revision?.() ?? revision) !== revision) {
      return end({ kind: "interrupted", reason: "The task changed during the skill replay." });
    }
    steps.push(binding.step);
    const result = await host.execute(binding.step.args, observed, { observationId: before.id, revision });
    const row: Args = { ok: result.ok, ...(result.detail ? { summary: result.detail } : {}), ...result.raw };
    const confirmation = pendingConfirmation(row);
    if (confirmation) return end({ kind: "pending_confirmation", reason: confirmation });
    if (controlDisconnected(tool, row) || hostResultInterruption(row)) {
      return end({ kind: "interrupted", reason: str(row.error) || "Control was interrupted." });
    }
    if (!result.ok || row.ok === false) return end(failureStop({ ...row, error: str(row.error) || result.detail }));
    if (!isControlRead(tool, binding.step.args)) {
      sequence += 1;
      const afterSource =
        result.observation && result.observation !== observed
          ? (result.observation as VerifiedSkillObservation)
          : await host.observe();
      if (afterSource.raw && (controlDisconnected(tool, afterSource.raw) || afterSource.raw.ok === false)) {
        return end({ kind: "interrupted", reason: str(afterSource.raw.error) || "The result could not be read." });
      }
      const held = pendingConfirmation(afterSource.raw);
      if (held) return end({ kind: "pending_confirmation", reason: held });
      if ((host.revision?.() ?? revision) !== revision) {
        return end({ kind: "interrupted", reason: "The task changed during the skill replay." });
      }
      const after = fromSkillObservation(afterSource, surface, revision, `replay-${sequence}`);
      if (after.id === before.id) return end({ kind: "unmet_expectation", reason: "No new observation followed the skill step." });
      const verdict = verifySkillEffect({ step: binding.step, before, after, result: row, instruction: step.instruction });
      if (verdict) return end(verdict);
    }
    completed += 1;
  }
  return { ok: true, status: "ok", completed, steps };
}
