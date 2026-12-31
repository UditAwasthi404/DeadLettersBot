/**
 * Compact desktop-control executor that runs on a local Ollama model.
 *
 * A small model cannot take the full agent context, so it gets the task, the
 * plan, recent actions and a short list of on-screen marks, and answers with
 * one constrained action. Anything it cannot do safely goes back to the main
 * model on the same step.
 */

import {
  type HostSourceStatuses,
  parseHostEffect,
  parseHostIdentity,
  parseHostSources,
  parseHostTelemetry,
} from "@agentos/shared";
import { logger } from "./logger.ts";

export interface LocalHostMark {
  id: number;
  name: string;
  role?: string;
  enabled?: boolean;
  disabled?: boolean;
}

/** A control from the result's `elements` listing. It has no mark number. */
export interface LocalHostElement {
  name: string;
  role?: string;
  enabled?: boolean;
  disabled?: boolean;
}

/** Everything known about the controls on screen, before any ranking. */
export interface HostTargetScope {
  marks: readonly LocalHostMark[];
  elements?: readonly LocalHostElement[];
  sources?: HostSourceStatuses;
  /** The listing is known to be incomplete. */
  truncated?: boolean;
}

export type HostTargetLookup =
  | { ok: true; mark: LocalHostMark }
  | { ok: false; reason: "missing" | "ambiguous" | "disabled" | "truncated" };

export interface LocalHostStep {
  action: string;
  target: string;
  ok: boolean;
  summary: string;
}

export interface LocalHostView {
  task: string;
  plan: string;
  frontWindow: string;
  marks: readonly LocalHostMark[];
  history: readonly LocalHostStep[];
  screenSize?: string;
  elements?: readonly LocalHostElement[];
  sources?: HostSourceStatuses;
  truncated?: boolean;
}

export type LocalHostDecision =
  | { kind: "act"; args: Record<string, unknown> }
  | { kind: "handoff"; reason: string };

export interface LocalHostConfig {
  model: string;
  baseUrl: string;
  timeoutMs: number;
  contextTokens: number;
}

const MARK_BUDGET = 32;
const MAX_LOCAL_STREAK = 8;
const MAX_LOCAL_STRIKES = 2;

const CHROME_LABEL =
  /^(minimi[sz]e|maximi[sz]e|restore|close|close tab|new tab|tab search|back|forward|reload|refresh|view site information|bookmark this tab|add this page to favou?rites.*|extensions|settings and more.*|start|show hidden icons|show desktop|workspace button|open gemini in chrome|ask google|control your music.*|enter reading mode.*)$/i;
const SYSTEM_LABEL =
  /\bpinned$|\brunning windows?\b|memory usage|tray input indicator|internet access|battery status|^volume |^clock |^notifications \d|\[\d+\]$/i;
const RISKY_LABEL =
  /\b(delete|remove|erase|uninstall|format|reset|discard|pay|buy|purchase|checkout|order|subscribe|send|post|publish|tweet|share|sign out|log out|logout|shut ?down|restart|install|download|allow|grant|trust|accept|agree|confirm|close|quit|exit|stop|kill|end task|transfer|donate|submit|save|upload|reply|empty)\b/i;
const SAFE_KEYS = new Set([
  "enter",
  "tab",
  "escape",
  "esc",
  "up",
  "down",
  "left",
  "right",
  "pagedown",
  "pageup",
  "home",
  "end",
  "space",
  "ctrl+f",
  "ctrl+l",
  "ctrl+a",
  "f5",
]);
const STOP_WORDS = new Set(
  "the and for with this that then from into open click type search tell me my on in to of a an is it pc computer page first result using use app https http www com start process".split(
    " ",
  ),
);

export function localHostConfig(
  env: Record<string, string | undefined> = process.env,
): LocalHostConfig | null {
  const model = (env.AGENTOS_LOCAL_HOST_MODEL ?? "").trim();
  if (!model || model === "0" || model === "off") return null;
  const base = (env.AGENTOS_LOCAL_HOST_URL || env.OLLAMA_BASE_URL || "http://127.0.0.1:11434")
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/v1$/, "");
  const timeout = Number(env.AGENTOS_LOCAL_HOST_TIMEOUT_MS);
  return {
    model,
    baseUrl: base,
    timeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 4_000,
    contextTokens: 2048,
  };
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

function norm(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const BROWSER_FRONT = /(chrome|edge|firefox|brave|opera|vivaldi)\s*$/i;

function isInput(mark: LocalHostElement): boolean {
  return mark.role === "Edit" || mark.role === "ComboBox" || mark.role === "Document";
}

/** The desktop caps an `elements` listing at this many controls. */
const ELEMENT_LIST_LIMIT = 160;
const INCOMPLETE_SOURCE = new Set(["truncated", "timeout", "failed"]);
const UNSAFE_MASK = new Set(["truncated", "timeout", "failed", "unavailable"]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Same normalization the desktop resolver uses for exact action targets. */
export function normalizeHostName(name: string): string {
  const clean = name
    .replace(/(?:[\uE000-\uF8FF]|\u200B|\u200C|\u200D|\uFEFF)/g, " ")
    .split("&&")
    .map((part) => part.replace(/&(?=[A-Za-z0-9])/g, ""))
    .join("&")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  // Symbol-only labels such as "+" keep their symbols.
  return clean.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || clean;
}

function isDisabled(control: LocalHostElement): boolean {
  return control.enabled === false || control.disabled === true;
}

function readControl(value: unknown): LocalHostElement | null {
  const row = record(value);
  if (!row || typeof row.name !== "string") return null;
  const states = Array.isArray(row.states) ? row.states : [];
  const off =
    row.enabled === false ||
    row.disabled === true ||
    row.isEnabled === false ||
    states.includes("disabled");
  return {
    name: row.name,
    ...(typeof row.role === "string" && row.role ? { role: row.role } : {}),
    ...(off ? { enabled: false } : {}),
  };
}

/** Read the complete control scope from one HostComputer result. */
export function readHostScope(row: Record<string, unknown>): HostTargetScope {
  const marks = Array.isArray(row.marks)
    ? row.marks.flatMap((item) => {
        const control = readControl(item);
        const id = record(item)?.id;
        return control && typeof id === "number" ? [{ id, ...control }] : [];
      })
    : [];
  const elements = Array.isArray(row.elements)
    ? row.elements.flatMap((item) => {
        const control = readControl(item);
        return control ? [control] : [];
      })
    : undefined;
  const sources = parseHostSources(row.sources);
  // Older desktops silently cut the legacy view listing at this cap.
  const capped =
    !sources &&
    Array.isArray(row.elements) &&
    row.elements.length === ELEMENT_LIST_LIMIT &&
    row.elements.every((item) => record(item)?.where !== undefined);
  const truncated =
    capped ||
    row.truncated === true ||
    row.marksTruncated === true ||
    row.elementsTruncated === true ||
    row.controlsTruncated === true;
  return {
    marks,
    ...(elements ? { elements } : {}),
    ...(sources ? { sources } : {}),
    ...(truncated ? { truncated } : {}),
  };
}

/** True when the listing cannot prove that a name is unique. */
export function hostScopeIncomplete(scope: HostTargetScope): boolean {
  if (scope.truncated) return true;
  const sources = scope.sources ?? {};
  if (sources.mask && UNSAFE_MASK.has(sources.mask)) return true;
  if (sources.ocr === "truncated") return true;
  if (sources.dom && INCOMPLETE_SOURCE.has(sources.dom)) return true;
  // An unavailable OCR engine alone still permits a safe native read.
  return Boolean(sources.uia && INCOMPLETE_SOURCE.has(sources.uia) && sources.dom !== "complete");
}

interface ScopeIndex {
  scope: HostTargetScope;
  incomplete: boolean;
  marks: Map<string, LocalHostMark[]>;
  elements: Map<string, LocalHostElement[]>;
  ids: Map<number, number>;
}

/** Shortlists remember the scope they were cut from. */
const shortlistScopes = new WeakMap<readonly LocalHostMark[], HostTargetScope>();

function group<T extends LocalHostElement>(items: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const key = normalizeHostName(item.name);
    if (!key) continue;
    const list = out.get(key);
    if (list) list.push(item);
    else out.set(key, [item]);
  }
  return out;
}

function fullScope(scope: HostTargetScope, shortlist?: readonly LocalHostMark[]): HostTargetScope {
  const origin = shortlistScopes.get(scope.marks) ?? (shortlist && shortlistScopes.get(shortlist));
  if (!origin) return scope;
  const marks =
    shortlistScopes.get(scope.marks) === origin
      ? origin.marks
      : [
          ...scope.marks,
          ...origin.marks.filter((mark) => !scope.marks.some((m) => m.id === mark.id)),
        ];
  const elements = scope.elements ?? origin.elements;
  const sources = scope.sources ?? origin.sources;
  return {
    marks,
    ...(elements ? { elements } : {}),
    ...(sources ? { sources } : {}),
    ...(scope.truncated || origin.truncated ? { truncated: true } : {}),
  };
}

function indexScope(scope: HostTargetScope): ScopeIndex {
  const ids = new Map<number, number>();
  for (const mark of scope.marks) ids.set(mark.id, (ids.get(mark.id) ?? 0) + 1);
  return {
    scope,
    incomplete: hostScopeIncomplete(scope),
    marks: group(scope.marks),
    elements: group(scope.elements ?? []),
    ids,
  };
}

function lookup(index: ScopeIndex, name: string): HostTargetLookup {
  if (index.incomplete) return { ok: false, reason: "truncated" };
  const key = normalizeHostName(name);
  if (!key || key === "icon") return { ok: false, reason: "missing" };
  const marks = index.marks.get(key) ?? [];
  const elements = index.elements.get(key) ?? [];
  // Both listings usually describe the same controls, so the larger count wins.
  if (Math.max(marks.length, elements.length) > 1) return { ok: false, reason: "ambiguous" };
  if (marks.some(isDisabled) || elements.some(isDisabled)) return { ok: false, reason: "disabled" };
  const mark = marks[0];
  if (!mark) return { ok: false, reason: "missing" };
  if ((index.ids.get(mark.id) ?? 0) > 1) return { ok: false, reason: "ambiguous" };
  return { ok: true, mark };
}

function checkMark(index: ScopeIndex, mark: LocalHostMark): HostTargetLookup {
  if (isDisabled(mark)) return { ok: false, reason: "disabled" };
  const found = lookup(index, mark.name);
  if (found.ok && found.mark.id !== mark.id) return { ok: false, reason: "missing" };
  return found;
}

/** Resolve one exact, unique, enabled control in the complete scope. */
export function resolveHostTarget(scope: HostTargetScope, name: string): HostTargetLookup {
  return lookup(indexScope(fullScope(scope)), name);
}

/** Check that a chosen mark is the one exact, enabled control of that name. */
export function checkHostMark(scope: HostTargetScope, mark: LocalHostMark): HostTargetLookup {
  return checkMark(indexScope(fullScope(scope)), mark);
}

/** Fuzzy matches for suggestions only. Never act on these. */
export function suggestHostTargets(scope: HostTargetScope, name: string, limit = 3): string[] {
  const needle = normalizeHostName(name);
  if (needle.length < 2) return [];
  const wanted = new Set(needle.split(" ").filter((word) => word.length > 2));
  const full = fullScope(scope);
  const scored = new Map<string, { name: string; score: number }>();
  for (const control of [...full.marks, ...(full.elements ?? [])]) {
    const hay = normalizeHostName(control.name);
    if (!hay || hay === needle || hay === "icon" || isDisabled(control) || scored.has(hay))
      continue;
    const shared = hay.split(" ").filter((word) => wanted.has(word)).length;
    const score = hay.startsWith(needle) ? 30 : hay.includes(needle) ? 20 : shared * 10;
    if (score) scored.set(hay, { name: control.name.slice(0, 80), score });
  }
  return [...scored.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((row) => row.name);
}

/** Identifies the observation a set of candidates belongs to. */
export interface HostScopeBinding {
  observationId: string;
  generation: number | undefined;
  identity: string;
  frontWindow: string;
  screenSize: string;
}

export function hostScopeBinding(row: Record<string, unknown>): HostScopeBinding {
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const identity = parseHostIdentity(row.identity);
  return {
    observationId: text(row.observationId) || text(record(row.observation)?.observationId),
    generation: typeof row.captureGeneration === "number" ? row.captureGeneration : undefined,
    identity: identity ? JSON.stringify([identity.window, identity.document, identity.epoch]) : "",
    frontWindow: text(row.frontWindow),
    screenSize: text(row.screenSize),
  };
}

export function hostScopeChanged(before: HostScopeBinding, after: HostScopeBinding): boolean {
  const differs = (a: unknown, b: unknown) =>
    a !== undefined && a !== "" && b !== undefined && b !== "" && a !== b;
  return (
    (after.observationId !== "" && after.observationId !== before.observationId) ||
    differs(before.generation, after.generation) ||
    differs(before.identity, after.identity) ||
    differs(before.frontWindow, after.frontWindow) ||
    differs(before.screenSize, after.screenSize)
  );
}

const CAPTURE_CODE =
  /captur|grab|post[_.:-]?read|postread|screenshot|no[_.:-]?(?:frame|observation|post)|(?:frame|observation)[_.:-]?(?:missing|failed|unavailable)|perception/;
const CAPTURE_TEXT =
  /\b(?:captur\w*|screenshot|post[- ]?read|grab|frame)\b[^.]{0,30}\b(?:fail\w*|unavailable|blank|timed out|missing|error)|\b(?:fail\w*|could not|couldn't|cannot|unable) (?:to )?(?:be )?(?:captur\w*|grab|take (?:a |the )?screenshot|read the screen)|\b(?:no|missing|short|empty|blank) (?:fresh |new |post[- ]?\w* )?(?:capture|screenshot|frame|observation|post[- ]?read)\b|could not be captured|display is not connected/i;

/** True when a result failed because the screen could not be read. */
export function hostCaptureFailed(
  args: Record<string, unknown>,
  row: Record<string, unknown>,
): boolean {
  if (args.action === "screenshot") return true;
  if (row.captureFailed === true || row.postReadFailed === true) return true;
  if (row.pixelEvidence === "failed") return true;
  const effect = parseHostEffect(row.effect);
  const codes = [parseHostTelemetry(row.telemetry)?.reason, effect?.proof];
  if (codes.some((code) => code && CAPTURE_CODE.test(code))) return true;
  const sources = parseHostSources(row.sources);
  const broken = (status?: string) => status === "timeout" || status === "failed";
  if (sources && (broken(sources.uia) || broken(sources.dom) || broken(sources.mask))) {
    if (sources.ocr !== "complete" && sources.dom !== "complete" && sources.uia !== "complete") {
      return true;
    }
  }
  const text = [row.error, row.summary]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .replace(/\s*\bMarks:\s[\s\S]*$/, "");
  if (CAPTURE_TEXT.test(text)) return true;
  // Input went out, yet nothing came back to judge it by.
  return (
    row.ok === true &&
    row.inputIssued === true &&
    row.verified === false &&
    !row.unchanged &&
    effect?.status !== "none" &&
    effect?.status !== "unexpected" &&
    !row.marks &&
    !row.elements &&
    !row.screenText &&
    !row.image &&
    !row.observation
  );
}

export const HOST_SCROLL_DIRECTIONS = ["up", "down", "left", "right"] as const;
export type HostScrollDirection = (typeof HOST_SCROLL_DIRECTIONS)[number];

export function hostScrollDirection(value: unknown): HostScrollDirection | null {
  return HOST_SCROLL_DIRECTIONS.find((direction) => direction === value) ?? null;
}

/** Instruction text without quoted literals or the control's own label. */
function instructionOnly(text: string, label = ""): string {
  let out = text
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/"[^"]*"|“[^”]*”|`[^`]*`|(?<!\w)'[^']*'(?!\w)/g, " ");
  const name = label.trim();
  if (name.length > 1) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    // A label such as "Search" can also be the verb, so only strip it where it names a control.
    out = out
      .replace(
        new RegExp(`(?<=\\b(?:in|into|inside|on|onto|the|a|to)\\s+)${escaped}(?![\\w])`, "gi"),
        " ",
      )
      .replace(
        new RegExp(`(?<![\\w])${escaped}(?=\\s+(?:box|bar|field|input|textbox)\\b)`, "gi"),
        " ",
      );
  }
  return out;
}

const EXPLICIT_SUBMIT =
  /\b(?:press(?:ing)?|hit(?:ting)?|tap|strike|push)\s+(?:the\s+)?(?:enter|return)\b|(?:\b(?:and|then)|,)\s*(?:then\s+)?(?:submit|execute)\b|^\s*submit\b|\bsubmit(?:ting)?\s+(?:it|this|that|the|your|form|search|query)\b/i;
const SEARCH_VERB =
  /(?:^|[,;:.]\s*|\b(?:and|then|to|please|now)\s+)(?:(?:do|perform|run|execute|start|submit)\s+(?:a|the)\s+)?(?:search|look\s*up|lookup|google|query)\b(?!\s*(?:box|bar|field|input|button|icon|results?|area|engine)\b)|\bsearch(?:ing)?\s+(?:for|up)\b|\bsearch\s+(?:on\s+)?(?:the\s+)?[\w.-]+(?:\s+[\w.-]+)?\s+for\b/i;
const NO_SUBMIT =
  /\b(?:without|don'?t|do not|never|no need to)\s+(?:\w+\s+)?(?:press|hit|submit|search)/i;

/** Whether the instruction itself asks to submit what is typed. Labels never count. */
export function hostSubmitIntent(
  instruction: string,
  label = "",
  options: { search?: boolean } = {},
): boolean {
  const plain = instruction.replace(/["“'](enter|return)["”']/gi, "$1");
  const text = instructionOnly(plain, label);
  if (NO_SUBMIT.test(text)) return false;
  if (EXPLICIT_SUBMIT.test(text)) return true;
  return options.search !== false && SEARCH_VERB.test(text);
}

/** A browser's Document is the whole web page, so only real fields take typing there. */
function typeTargets<T extends LocalHostElement>(view: LocalHostView, marks: readonly T[]): T[] {
  const browser = BROWSER_FRONT.test(view.frontWindow);
  const fields = marks.filter(
    (mark) =>
      mark.role === "Edit" || mark.role === "ComboBox" || (mark.role === "Document" && !browser),
  );
  const usable = fields.length
    ? fields
    : marks.filter((mark) => mark.role !== "Document" && FIELD_LABEL.test(mark.name));
  return usable.filter(
    (mark) =>
      !/password|passcode|card|cvv|otp/i.test(mark.name) &&
      !(
        /address (and search )?bar|omnibox/i.test(mark.name) &&
        !/address bar|url bar/i.test(view.task)
      ),
  );
}

/** Keep the marks a small model is likely to need, in their original order. */
export function pickLocalMarks(
  view: Pick<LocalHostView, "task" | "plan" | "marks" | "elements" | "sources" | "truncated"> & {
    frontWindow?: string;
  },
): LocalHostMark[] {
  // Count duplicates over the whole scope before anything is ranked or cut.
  const scope = indexScope(fullScope(view));
  const browser = BROWSER_FRONT.test(view.frontWindow ?? "");
  const focus = new Set(words(`${view.task} ${view.plan}`));
  const taskText = ` ${norm(`${view.task} ${view.plan}`)} `;
  const scored: Array<{ mark: LocalHostMark; score: number; index: number }> = [];
  scope.scope.marks.forEach((mark, index) => {
    const name = mark.name.trim();
    if (!name || name === "icon" || name.length < 2) return;
    if (isDisabled(mark) || scope.elements.get(normalizeHostName(name))?.some(isDisabled)) return;
    if (browser && mark.role === "Document") return;
    if (
      /address (and search )?bar|omnibox/i.test(name) &&
      !/address bar|url bar/i.test(view.task)
    ) {
      return;
    }
    const label = norm(name);
    const named = label.length > 3 && taskText.includes(` ${label} `);
    const hits = words(name).filter((word) => focus.has(word)).length;
    const chrome = CHROME_LABEL.test(name) || SYSTEM_LABEL.test(name);
    if (chrome && !named && hits === 0) return;
    let score = hits * 10 + (named ? 20 : 0);
    if (isInput(mark)) score += 8;
    if (/\bsearch\b/i.test(name)) score += 4;
    if (chrome) score -= 6;
    score -= index * 0.05;
    scored.push({ mark, score, index });
  });
  const picked = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, MARK_BUDGET)
    .sort((a, b) => a.index - b.index)
    .map((row) => row.mark);
  // Ambiguous marks stay listed so the model sees them; resolving one hands off.
  shortlistScopes.set(picked, scope.scope);
  return picked;
}

export const LOCAL_HOST_SYSTEM = `You control a Windows PC one step at a time. Reply with one JSON object.
Actions:
{"action":"click","mark":N} click the listed control
{"action":"double_click","mark":N}
{"action":"type","mark":N,"text":"...","submit":false} type into that field; submit:true presses Enter
{"action":"key","key":"enter"} press a key
{"action":"scroll","direction":"down"} direction is up, down, left or right
{"action":"wait"} wait for a page that is still loading
{"action":"launch","target":"App name"} open an app the task names
{"action":"open_url","url":"https://..."} open a URL written in the task
{"action":"handoff"} the task is finished, the next step needs a shell command or file work, the target is not listed, or you are unsure
Rules: do the next unfinished step of the task. Use only listed mark numbers. Do not repeat a step that already worked. Use submit:true only when the task asks for a search or to press Enter, never because of a field's label. Never click window close or taskbar items unless the task asks.`;

const PASSIVE_ACTIONS = new Set(["screenshot", "wait", "elements", "windows", "move"]);

function planSteps(plan: string): string[] {
  return plan
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim())
    .filter(Boolean);
}

const WAIT_ONLY =
  /^(?:wait|pause)\b(?!.*\b(?:then|and)\s+(?:click|type|press|select|open|search|scroll)\b)/i;
const OPEN_STEP =
  /^(?:(?:in|into|using|with|from|on)\b[^,]*,\s*)?(?:launch|open|start|navigate|go to|visit|load)\b|^(?:enter|type|paste|input)\s+["'“]?https?:\/\//i;

function covers(step: LocalHostStep, line: string): boolean {
  const target = new Set(words(step.target));
  if (words(line).some((word) => target.has(word))) return true;
  if ((step.action === "run" || step.action === "launch") && OPEN_STEP.test(line)) {
    return !/\b(?:result|post|link|article|video)\b/i.test(line);
  }
  if (step.action === "type" && ENTRY_STEP.test(line)) return true;
  if (step.action === "scroll" && /\bscroll\b/i.test(line)) return true;
  if (
    step.action === "click" &&
    ORDINAL_STEP.test(line) &&
    /\b(?:click|open|select)\b/i.test(line)
  ) {
    return true;
  }
  return false;
}

/** The first plan line that completed actions have not covered yet. */
export function nextPlanStep(
  view: Pick<LocalHostView, "plan" | "history"> & { frontWindow?: string },
): string {
  const steps = planSteps(view.plan);
  if (steps.length < 2) return "";
  let index = 0;
  const skipWaits = () => {
    while (index < steps.length && WAIT_ONLY.test(steps[index] ?? "")) index += 1;
  };
  skipWaits();
  for (const step of view.history) {
    if (!step.ok || PASSIVE_ACTIONS.has(step.action) || index >= steps.length) continue;
    const current = steps[index] ?? "";
    const following = steps[index + 1] ?? "";
    if (covers(step, current)) {
      index += 1;
      // One command often both launches the browser and opens the page.
      const openedUrl = step.target.match(/https?:\/\/[^\s"'`]+/)?.[0];
      if (
        step.action === "run" &&
        OPEN_STEP.test(current) &&
        (OPEN_STEP.test(following) ||
          (openedUrl !== undefined &&
            following.includes(openedUrl) &&
            /address bar|url bar/i.test(following))) &&
        words(following).some((word) => words(step.target).includes(word))
      ) {
        index += 1;
      }
      // Focusing a field and typing into it happen in one action.
      if (
        step.action === "type" &&
        ENTRY_STEP.test(following) &&
        !ORDINAL_STEP.test(following) &&
        !/\b(?:type|enter|input|fill|write)\b/i.test(current)
      ) {
        index += 1;
      }
    } else if (following && covers(step, following)) {
      index += 2;
    }
    skipWaits();
  }
  const current = steps[index] ?? "";
  const last = view.history[view.history.length - 1];
  // Some searches open the matching page directly.
  if (last?.ok && last.action === "type" && ORDINAL_STEP.test(current) && view.frontWindow) {
    const query = last.target.match(/"([^"]+)"$/)?.[1] ?? "";
    const title = norm(view.frontWindow);
    if (query && title.startsWith(norm(query)) && !/\bsearch\b/.test(title)) {
      index += 1;
      skipWaits();
    }
  }
  return steps[index] ?? "";
}

export function buildLocalHostPrompt(view: LocalHostView, marks: readonly LocalHostMark[]): string {
  const upcoming = nextPlanStep(view);
  const history = view.history
    .slice(-6)
    .map(
      (step) =>
        `- ${step.ok ? "ok" : "FAILED"} ${step.action}${step.target ? ` ${step.target}` : ""}: ${step.summary.slice(0, 110)}`,
    )
    .join("\n");
  const list = marks
    .map((mark) => `${mark.id} ${isInput(mark) ? "[input] " : ""}${mark.name.slice(0, 60)}`)
    .join("\n");
  return [
    `Task: ${view.task.slice(0, 600)}`,
    view.plan ? `Plan:\n${view.plan.slice(0, 700)}` : "",
    `Done so far:\n${history || "- nothing yet"}`,
    upcoming ? `Likely next step: ${upcoming}` : "",
    `Front window: ${view.frontWindow.slice(0, 120) || "unknown"}`,
    `Controls:\n${list || "(none)"}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function variant(action: string, fields: Record<string, unknown> = {}) {
  return {
    type: "object",
    properties: { action: { const: action }, ...fields },
    required: ["action", ...Object.keys(fields)],
    additionalProperties: false,
  };
}

/** One shape per action, offering only controls that would pass validation. */
function outputSchema(view: LocalHostView, marks: readonly LocalHostMark[]) {
  const index = indexScope(fullScope(view, marks));
  const usable = marks.filter((item) => checkMark(index, item).ok);
  const clickable = usable.filter((item) => clickAllowed(item, view));
  const upcoming = nextPlanStep(view);
  const fields =
    !upcoming || ENTRY_STEP.test(upcoming)
      ? typeTargets(view, index.scope.marks).filter((item) => usable.includes(item))
      : [];
  const ids = (list: readonly LocalHostMark[]) => ({
    type: "integer",
    enum: list.map((item) => item.id),
  });
  const text = { type: "string" };
  return {
    anyOf: [
      ...(clickable.length
        ? [
            variant("click", { mark: ids(clickable) }),
            variant("double_click", { mark: ids(clickable) }),
          ]
        : []),
      ...(fields.length
        ? [variant("type", { mark: ids(fields), text, submit: { type: "boolean" } })]
        : []),
      variant("key", { key: { type: "string", enum: [...SAFE_KEYS] } }),
      variant("scroll", { direction: { type: "string", enum: [...HOST_SCROLL_DIRECTIONS] } }),
      variant("wait"),
      variant("launch", { target: text }),
      variant("open_url", { url: text }),
      variant("handoff"),
    ],
  };
}

function grounded(value: string, source: string): boolean {
  const needle = norm(value);
  if (!needle) return false;
  return ` ${norm(source)} `.includes(` ${needle} `);
}

function riskyFor(name: string, task: string): boolean {
  const match = name.match(RISKY_LABEL);
  if (!match) return false;
  return !grounded(match[0], task);
}

function screenCenter(size: string | undefined): { x: number; y: number } {
  const [w, h] = (size ?? "1280x720").split("x").map(Number);
  return { x: Math.round((w || 1280) / 2), y: Math.round((h || 720) / 2) };
}

const FIELD_LABEL =
  /\b(search|find|type|enter|message|chat|ask|write|input|editor|name|email|query|prompt|filter|comment|note|text)\b/i;
const ORDINAL_STEP =
  /\b(first|second|third|top(?![\s-]+(?:nav|navigation|menu|bar|left|right|corner|header|toolbar|of the))|next|last|latest|newest|any)\b/i;
const ENTRY_STEP =
  /\b(search(?:ing)?|typ(?:e|ing)|enter(?:ing)?|fill|input|writ(?:e|ing)|look up|lookup|query|find|paste|prompt)\b/i;

function typedQuery(view: LocalHostView): string {
  for (let i = view.history.length - 1; i >= 0; i -= 1) {
    const step = view.history[i];
    if (step?.ok && step.action === "type") return step.target.match(/"([^"]+)"$/)?.[1] ?? "";
  }
  return "";
}

/** A click should land on something the task talks about. */
function relevantClick(mark: LocalHostMark, view: LocalHostView): boolean {
  const upcoming = nextPlanStep(view);
  const focus = upcoming || `${view.task} ${view.plan}`;
  const tokens = (text: string) => norm(text).split(" ").filter(Boolean);
  const meaningful = (text: string) =>
    tokens(text).filter((word) => word.length > 1 && !FILLER.has(word));
  const own = tokens(mark.name);
  if (ORDINAL_STEP.test(upcoming) || (!upcoming && ORDINAL_STEP.test(focus) && typedQuery(view))) {
    const query = typedQuery(view);
    const wanted = new Set(meaningful(query || focus));
    if (wanted.size === 0) for (const word of meaningful(view.task)) wanted.add(word);
    return !isInput(mark) && own.some((word) => wanted.has(word));
  }
  const wanted = new Set(meaningful(focus));
  if (own.some((word) => wanted.has(word))) return true;
  return ENTRY_STEP.test(focus) && (isInput(mark) || /\bsearch\b/i.test(mark.name));
}

function clickAllowed(mark: LocalHostMark, view: LocalHostView): boolean {
  if (riskyFor(mark.name, view.task)) return false;
  if (
    (CHROME_LABEL.test(mark.name) || SYSTEM_LABEL.test(mark.name)) &&
    !grounded(mark.name, view.task)
  ) {
    return false;
  }
  return relevantClick(mark, view);
}

const FILLER = new Set(
  "the a an and or to of on in into for with then click press tap open go select choose button tab menu page this that it my pc computer use using app first second third top next last latest newest any result results search article link item entry post video box field enter type input wait load loads navigate launch website site browser".split(
    " ",
  ),
);

const BROWSER_COMMANDS: Array<[RegExp, string]> = [
  [/\b(microsoft )?edge\b/i, "msedge"],
  [/\bchrome\b/i, "chrome"],
  [/\bbrave\b/i, "brave"],
  [/\bfirefox\b/i, "firefox"],
];

/** The control a plan step names outright. */
function namedTarget(step: string): { name: string; quoted: boolean } | null {
  const verb = step.search(/\b(?:click|press|tap|select|choose)\b/i);
  const after = verb < 0 ? "" : step.slice(verb);
  const quoted = /\b(?:then|and)\s+(?:click|press|select|type)\b/i.test(after)
    ? []
    : [...after.matchAll(/["“]([^"”]{2,80})["”]|(?<!\w)'([^']{2,80})'(?!\w)/g)].map(
        (match) => match[1] ?? match[2] ?? "",
      );
  if (quoted.length === 1 && quoted[0]) return { name: quoted[0], quoted: true };
  const bare = step.match(
    /^(?:click|press|tap|select|choose)\s+(?:on\s+)?(?:the\s+)?["“]?(.+?)["”]?(?:\s+(?:button|tab|menu|link|option|icon))?\.?$/i,
  )?.[1];
  return bare ? { name: bare, quoted: false } : null;
}

function currentStep(view: LocalHostView): string {
  const steps = planSteps(view.plan);
  return steps.length === 1 ? (steps[0] ?? "") : nextPlanStep(view);
}

function suggestionNote(scope: HostTargetScope, name: string): string {
  const similar = suggestHostTargets(scope, name);
  return similar.length ? `; similar: ${similar.map((item) => `"${item}"`).join(", ")}` : "";
}

/** Why a model-chosen click disagrees with the control the step names. */
function exactNameProblem(mark: LocalHostMark, view: LocalHostView, index: ScopeIndex): string {
  const step = currentStep(view);
  if (!step || ORDINAL_STEP.test(step)) return "";
  if (ENTRY_STEP.test(step.replace(/\bsearch (?:results?|list|entry)\b/gi, "result"))) return "";
  const target = namedTarget(step);
  if (!target) return "";
  const key = normalizeHostName(target.name);
  if (key === normalizeHostName(mark.name)) return "";
  if (index.marks.has(key) || index.elements.has(key)) {
    return `step names "${target.name}", not "${mark.name}"`;
  }
  return target.quoted
    ? `no control named "${target.name}"${suggestionNote(index.scope, target.name)}`
    : "";
}

function lookupProblem(found: Exclude<HostTargetLookup, { ok: true }>, name: string): string {
  if (found.reason === "truncated") return SCOPE_TRUNCATED;
  if (found.reason === "ambiguous") return `ambiguous control "${name}"`;
  if (found.reason === "disabled") return `disabled control "${name}"`;
  return "mark is not listed";
}

const SCOPE_TRUNCATED = "control listing is incomplete";
const SCOPE_AMBIGUOUS = "ambiguous control";

/** The single direction a scroll step asks for, if it states one. */
export function plannedScrollDirection(step: string): HostScrollDirection | null {
  const text = instructionOnly(step);
  if (!/\bscroll/i.test(text)) return null;
  const found = new Set(
    [
      ...text.matchAll(
        /\bscroll\w*\s+(?:(?:the|this)\s+(?:page|list|window|screen|pane|panel)\s+)?(?:(?:all the way|further|slightly|horizontally|vertically)\s+)?(?:to\s+(?:the\s+)?)?(up|down|left|right)(?:wards?)?\b/gi,
      ),
    ].map((match) => (match[1] ?? "").toLowerCase()),
  );
  return found.size === 1 ? hostScrollDirection([...found][0]) : null;
}

const IMPLIED_SUBMIT =
  /(?:^|[,;:.]\s*|\b(?:and|then|to|please)\s+)(?:find(?!\s+(?:the\s+)?(?:[\w-]+\s+)?(?:search|text|input)?\s*(?:box|bar|field|input)\b)|look for|filter|send|ask|rename|research)\b|\b(?:enter|return) key\b|\bwith (?:enter|return)\b|\b(?:confirm|apply) (?:it|the)\b/i;

const NAVIGATE_SUBMIT =
  /\b(?:navigate|go to|visit|browse)\b|\b(?:open|load)\s+(?:the\s+)?(?:url|address|website|site|link)\b/i;

/** Submit intent for a model-proposed entry: the step, or the user's own request. */
export function modelSubmitAllowed(
  view: Pick<LocalHostView, "task" | "plan" | "history"> & { frontWindow?: string },
  label: string,
): boolean {
  const steps = planSteps(view.plan);
  const step = steps.length === 1 ? (steps[0] ?? "") : nextPlanStep(view);
  if (step) {
    if (NO_SUBMIT.test(instructionOnly(step, label))) return false;
    const following = steps[steps.indexOf(step) + 1] ?? "";
    if (hostSubmitIntent(step, label)) return true;
    if (/^\s*(?:press|hit|submit)\b/i.test(following) && hostSubmitIntent(following, label)) {
      return true;
    }
  }
  const implied = (text: string) => {
    const plain = instructionOnly(text, label);
    return !NO_SUBMIT.test(plain) && IMPLIED_SUBMIT.test(plain);
  };
  if (step && implied(step)) return true;
  if (NAVIGATE_SUBMIT.test(instructionOnly(step || view.task, label))) return true;
  // Plans often paraphrase "search for X" as "type X".
  if (NO_SUBMIT.test(instructionOnly(view.task, label))) return false;
  return (
    hostSubmitIntent(view.task, label) ||
    implied(view.task) ||
    (!step && (hostSubmitIntent(view.plan, label) || implied(view.plan)))
  );
}

/** Turn the model's JSON into HostComputer arguments, or hand the step back. */
export function resolveLocalHostAction(
  raw: unknown,
  view: LocalHostView,
  marks: readonly LocalHostMark[],
): LocalHostDecision {
  const handoff = (reason: string): LocalHostDecision => ({ kind: "handoff", reason });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return handoff("unreadable output");
  const out = raw as Record<string, unknown>;
  if ("actions" in out) return handoff("one action per decision");
  const action = typeof out.action === "string" ? out.action : "";
  const str = (key: string) => (typeof out[key] === "string" ? (out[key] as string).trim() : "");
  const source = `${view.task}\n${view.plan}`;
  const last = view.history[view.history.length - 1];
  const mark =
    typeof out.mark === "number" ? marks.find((item) => item.id === out.mark) : undefined;
  const index = indexScope(fullScope(view, marks));
  const targetProblem = (): string => {
    if (!mark) {
      const named = str("element");
      return named ? `mark is not listed${suggestionNote(index.scope, named)}` : "";
    }
    if (out.element !== undefined && out.element !== null && out.element !== "") {
      if (normalizeHostName(str("element")) !== normalizeHostName(mark.name)) {
        return `mark ${mark.id} is "${mark.name}", not "${str("element")}"`;
      }
    }
    const found = checkMark(index, mark);
    return found.ok ? "" : lookupProblem(found, mark.name);
  };

  switch (action) {
    case "click":
    case "double_click": {
      const problem = targetProblem();
      if (problem) return handoff(problem);
      if (!mark) return handoff("mark is not listed");
      if (riskyFor(mark.name, view.task)) return handoff(`risky control "${mark.name}"`);
      if (
        (CHROME_LABEL.test(mark.name) || SYSTEM_LABEL.test(mark.name)) &&
        !grounded(mark.name, view.task)
      ) {
        return handoff(`window chrome "${mark.name}"`);
      }
      if (last && last.action === action && norm(last.target) === norm(mark.name)) {
        return handoff("repeated click");
      }
      const inexact = exactNameProblem(mark, view, index);
      if (inexact) return handoff(inexact);
      if (!relevantClick(mark, view)) return handoff(`unrelated control "${mark.name}"`);
      return { kind: "act", args: { action, mark: mark.id, element: mark.name } };
    }
    case "type": {
      const text = str("text");
      const problem = targetProblem();
      if (problem) return handoff(problem);
      if (!mark) return handoff("type needs a listed field");
      const upcoming = nextPlanStep(view);
      if (upcoming && !ENTRY_STEP.test(upcoming)) return handoff("next step is not typing");
      if (!typeTargets(view, index.scope.marks).some((item) => item.id === mark.id)) {
        return handoff(`"${mark.name}" is not a text field`);
      }
      if (!text || text.length > 300 || !grounded(text, source))
        return handoff("text is not from the task");
      if (/password|passcode|card|cvv|otp/i.test(mark.name)) return handoff("sensitive field");
      if (
        /address (and search )?bar|omnibox/i.test(mark.name) &&
        !/address bar|url bar/i.test(view.task)
      ) {
        return handoff("address bar");
      }
      if (
        view.history.some((step) => step.ok && step.action === "type" && step.target.includes(text))
      ) {
        return handoff("already typed");
      }
      return {
        kind: "act",
        args: {
          action,
          mark: mark.id,
          element: mark.name,
          text,
          ...(out.submit === true && modelSubmitAllowed(view, mark.name) ? { submit: true } : {}),
        },
      };
    }
    case "key": {
      const key = str("key").toLowerCase().replace(/\s+/g, "");
      if (!SAFE_KEYS.has(key)) return handoff(`key "${key}" is not allowed`);
      if (last?.action === "key" && last.target === key) return handoff("repeated key");
      if (
        key === "enter" &&
        last?.action === "type" &&
        !modelSubmitAllowed({ ...view, history: view.history.slice(0, -1) }, "") &&
        !hostSubmitIntent(currentStep(view))
      ) {
        return handoff("the task does not ask to submit");
      }
      return { kind: "act", args: { action, key } };
    }
    case "scroll": {
      const planned = plannedScrollDirection(currentStep(view));
      const direction =
        out.direction === undefined ? (planned ?? "down") : hostScrollDirection(out.direction);
      if (!direction) {
        return handoff(`unsupported scroll direction "${String(out.direction).slice(0, 40)}"`);
      }
      if (planned && planned !== direction) {
        return handoff(`step scrolls ${planned}, not ${direction}`);
      }
      if (last?.action === "scroll") return handoff("repeated scroll");
      return {
        kind: "act",
        args: { action, direction, delta: 480, ...screenCenter(view.screenSize) },
      };
    }
    case "wait": {
      if (!last || !["run", "launch", "type", "focus"].includes(last.action)) {
        return handoff("nothing is loading");
      }
      return { kind: "act", args: { action, ms: 1200 } };
    }
    case "launch": {
      const target = str("target");
      if (
        !target ||
        target.length > 80 ||
        /[\r\n|&;<>`$\\/:]/.test(target) ||
        !grounded(target, source) ||
        !` ${norm(source)} `.match(
          new RegExp(
            ` (?:open|launch|start|run|switch to|focus) (?:the |my |up )?${norm(target)} `,
          ),
        )
      ) {
        return handoff("app is not named in the task");
      }
      if (grounded(target, view.frontWindow)) return handoff("app is already in front");
      if (
        view.history.some((step) => step.action === "launch" && norm(step.target) === norm(target))
      ) {
        return handoff("already launched");
      }
      return { kind: "act", args: { action, target } };
    }
    case "open_url": {
      const url = str("url");
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return handoff("invalid url");
      }
      if (
        !/^https?:$/.test(parsed.protocol) ||
        /['"\s`$;|&<>]/.test(url) ||
        !view.task.includes(url)
      ) {
        return handoff("url is not in the task");
      }
      if (view.history.some((step) => step.target.includes(parsed.hostname)))
        return handoff("url already opened");
      const browser = BROWSER_COMMANDS.find(([pattern]) => pattern.test(view.task))?.[1];
      return {
        kind: "act",
        args: {
          action: "run",
          command: browser ? `Start-Process ${browser} '${url}'` : `Start-Process '${url}'`,
        },
      };
    }
    case "handoff":
      return handoff("model handed back");
    default:
      return handoff(`unknown action "${action}"`);
  }
}

/** Plan steps that need reading, reporting or shell work from the main model. */
const MAIN_MODEL_STEP =
  /^(?:read|report|tell|answer|extract|summari[sz]e|find out|note|record|provide|return|reply|prepare|compile|compose|draft|describe|explain|locate|identify|observe|create|rename|delete|remove|write (?:a |the )?(?:file|folder)|save|copy|move|install|download|run|execute|verify|confirm)\b/i;

function needsMainModel(step: string): boolean {
  if (!MAIN_MODEL_STEP.test(step)) return false;
  // "Locate the search box and type ..." is still a typing step.
  return !(
    /^(?:locate|identify|find)\b/i.test(step) &&
    /\b(?:type|enter|input|fill|paste|click|press)\b/i.test(step)
  );
}

/** Steps with exactly one sensible control need no model call. */
export function obviousHostAction(
  view: LocalHostView,
  marks: readonly LocalHostMark[],
  upcoming: string,
): LocalHostDecision | null {
  if (!upcoming || needsMainModel(upcoming)) return null;
  const index = indexScope(fullScope(view, marks));
  const all = index.scope.marks;
  const accept = (raw: Record<string, unknown>) => {
    const decision = resolveLocalHostAction(raw, { ...view, ...index.scope }, all);
    return decision.kind === "act" ? decision : null;
  };
  const clickStep = upcoming.replace(/\bsearch (?:results?|list|entry)\b/gi, "result");
  if (ENTRY_STEP.test(clickStep) && !ORDINAL_STEP.test(upcoming)) {
    const steps = planSteps(view.plan);
    const following = steps[steps.indexOf(upcoming) + 1] ?? "";
    const entry =
      /\b(?:click|focus|select|activate|find|locate)\b/i.test(upcoming) &&
      !/\b(?:type|enter|input|fill|write)\b/i.test(upcoming) &&
      /\b(?:type|enter|input|fill|write|search for)\b/i.test(following)
        ? `${upcoming} ${following}`
        : upcoming;
    const quoted = [...view.task.matchAll(/["“]([^"”]{1,120})["”]/g)]
      .map((match) => match[1] ?? "")
      .filter((text) => grounded(text, entry));
    if (index.incomplete) return null;
    const fields = typeTargets(view, all).filter((mark) => isInput(mark) && !isDisabled(mark));
    const search = fields.filter((mark) => /\bsearch\b/i.test(mark.name));
    const field = search.length === 1 ? search[0] : fields.length === 1 ? fields[0] : undefined;
    // A rival field that only the elements listing shows makes the choice a guess.
    const listed = typeTargets(view, index.scope.elements ?? []).filter(
      (item) => isInput(item) && !isDisabled(item),
    );
    const rivals =
      search.length === 1 ? listed.filter((item) => /\bsearch\b/i.test(item.name)) : listed;
    if (rivals.length > 1) return null;
    if (
      quoted.length === 1 &&
      field &&
      (search.length === 1 || !BROWSER_FRONT.test(view.frontWindow))
    ) {
      return accept({
        action: "type",
        mark: field.id,
        text: quoted[0],
        submit:
          hostSubmitIntent(entry, field.name, { search: false }) ||
          (/^\s*search\b/i.test(entry) && hostSubmitIntent(entry, field.name)),
      });
    }
    return null;
  }
  if (ORDINAL_STEP.test(upcoming)) {
    const query = typedQuery(view);
    if (!query || !/\b(first|top)\b/i.test(upcoming)) return null;
    const found = lookup(index, query);
    return found.ok && !isInput(found.mark)
      ? accept({ action: "click", mark: found.mark.id })
      : null;
  }
  const named = namedTarget(upcoming)?.name;
  if (!named) return null;
  const found = lookup(index, named);
  return found.ok && !isInput(found.mark) ? accept({ action: "click", mark: found.mark.id }) : null;
}

/** Why the step's named control cannot be resolved, so the caller can inspect or ask. */
export function hostTargetBlocker(
  view: LocalHostView,
  upcoming = currentStep(view),
): { reason: "ambiguous" | "truncated"; name: string } | null {
  if (!upcoming || needsMainModel(upcoming)) return null;
  const clickStep = upcoming.replace(/\bsearch (?:results?|list|entry)\b/gi, "result");
  const ordinal = ORDINAL_STEP.test(upcoming);
  if (!ordinal && ENTRY_STEP.test(clickStep)) return null;
  const name = ordinal ? typedQuery(view) : namedTarget(upcoming)?.name;
  if (!name) return null;
  const found = resolveHostTarget(view, name);
  return !found.ok && (found.reason === "ambiguous" || found.reason === "truncated")
    ? { reason: found.reason, name }
    : null;
}

export async function askLocalHostModel(
  config: LocalHostConfig,
  view: LocalHostView,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<{ decision: LocalHostDecision; raw: string; ms: number }> {
  const started = performance.now();
  const marks = pickLocalMarks(view);
  const upcoming = nextPlanStep(view);
  if (planSteps(view.plan).length > 1 && (!upcoming || needsMainModel(upcoming))) {
    return {
      decision: { kind: "handoff", reason: "model handed back" },
      raw: "",
      ms: 0,
    };
  }
  const shortcut = obviousHostAction(view, marks, upcoming);
  if (shortcut) return { decision: shortcut, raw: "shortcut", ms: 0 };
  const blocked = hostTargetBlocker(view);
  if (blocked) {
    const reason =
      blocked.reason === "truncated" ? SCOPE_TRUNCATED : `${SCOPE_AMBIGUOUS} "${blocked.name}"`;
    return { decision: { kind: "handoff", reason }, raw: "", ms: 0 };
  }
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const response = await fetchImpl(`${config.baseUrl}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify({
      model: config.model,
      stream: false,
      think: false,
      keep_alive: "30m",
      format: outputSchema(view, marks),
      options: { temperature: 0, num_ctx: config.contextTokens, num_predict: 80 },
      messages: [
        { role: "system", content: LOCAL_HOST_SYSTEM },
        { role: "user", content: buildLocalHostPrompt(view, marks) },
      ],
    }),
  });
  if (!response.ok) throw new Error(`local model returned ${response.status}`);
  const body = (await response.json()) as { message?: { content?: string } };
  const raw = body.message?.content ?? "";
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  return {
    decision: resolveLocalHostAction(parsed, view, marks),
    raw,
    ms: Math.round(performance.now() - started),
  };
}

function describeTarget(args: Record<string, unknown>): string {
  const parts = [args.element, args.target, args.key, args.command, args.direction]
    .filter((value) => typeof value === "string" && value)
    .map(String);
  if (typeof args.text === "string" && args.text) parts.push(`"${args.text}"`);
  return parts.join(" ").slice(0, 160);
}

/** At most one warmup per model is in flight across every turn in this process. */
const warmups = new WeakMap<typeof fetch, Map<string, Promise<boolean>>>();
const localCircuits = new Map<string, { failures: number; openUntil: number }>();

function localProbeMs(env: Record<string, string | undefined> = process.env): number {
  const value = Number(env.AGENTOS_LOCAL_HOST_PROBE_MS);
  return Number.isFinite(value) && value >= 200 && value <= 5_000 ? value : 1_500;
}

function circuitOpen(key: string, now = Date.now()): boolean {
  const row = localCircuits.get(key);
  return Boolean(row && row.openUntil > now);
}

function noteLocalFailure(key: string, now = Date.now()): void {
  const row = localCircuits.get(key) ?? { failures: 0, openUntil: 0 };
  row.failures += 1;
  const backoff = Math.min(60_000, 1_000 * 2 ** Math.min(row.failures, 5));
  row.openUntil = now + backoff;
  localCircuits.set(key, row);
}

function noteLocalSuccess(key: string): void {
  localCircuits.delete(key);
}

/** Test hook. Production code never clears the circuit except after a successful probe. */
export function resetLocalHostCircuit(): void {
  localCircuits.clear();
}

function sharedWarmup(config: LocalHostConfig, fetchImpl: typeof fetch): Promise<boolean> {
  let pending = warmups.get(fetchImpl);
  if (!pending) {
    pending = new Map();
    warmups.set(fetchImpl, pending);
  }
  const key = `${config.baseUrl}\n${config.model}`;
  if (circuitOpen(key)) return Promise.resolve(false);
  const running = pending.get(key);
  if (running) return running;
  const started = performance.now();
  const owner = pending;
  const warmup = (async () => {
    const response = await fetchImpl(`${config.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(localProbeMs()),
      body: JSON.stringify({
        model: config.model,
        messages: [],
        keep_alive: "30m",
        options: { num_ctx: config.contextTokens },
      }),
    });
    if (response.ok) noteLocalSuccess(key);
    else noteLocalFailure(key);
    return response.ok;
  })()
    .catch((error: unknown) => {
      noteLocalFailure(key);
      logger.warn(
        {
          model: config.model,
          ms: Math.round(performance.now() - started),
          reason: error instanceof Error ? error.message : String(error),
        },
        "local host warmup failed",
      );
      return false;
    })
    .finally(() => owner.delete(key));
  pending.set(key, warmup);
  return warmup;
}

/** Per-turn state for the local executor. */
export class LocalHostExecutor {
  private history: LocalHostStep[] = [];
  private marks: LocalHostMark[] = [];
  private scope: HostTargetScope = { marks: [] };
  private binding: HostScopeBinding = hostScopeBinding({});
  private epoch = 0;
  private frontWindow = "";
  private screenSize: string | undefined;
  private lastWasHost = false;
  private streak = 0;
  private strikes = 0;
  private disabled = false;
  private usedThisStep = false;
  private ready: Promise<boolean> | null = null;
  private warm = false;

  constructor(
    private readonly config: LocalHostConfig,
    private readonly task: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Load the model onto the GPU while the main model takes the first step. */
  prewarm(): void {
    if (this.ready) return;
    this.ready = sharedWarmup(this.config, this.fetchImpl).then((ok) => {
      this.warm = ok;
      if (!ok) this.disabled = true;
      return ok;
    });
  }

  private setScope(scope: HostTargetScope): void {
    this.scope = scope;
    this.marks = [...scope.marks];
    this.epoch += 1;
  }

  observe(
    toolName: string,
    args: Record<string, unknown>,
    payload: unknown,
    failed: boolean,
  ): void {
    if (toolName !== "HostComputer") {
      this.lastWasHost = false;
      return;
    }
    const row = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
    const ok =
      !failed && row.ok !== false && row.verified !== false && !row.forceReplan && !row.stale;
    if (row.stopped === true || row.paused === true || row.needsConfirmation === true) {
      this.disabled = this.disabled || row.stopped === true;
    }
    if (typeof row.frontWindow === "string") this.frontWindow = row.frontWindow;
    if (typeof row.screenSize === "string") this.screenSize = row.screenSize;
    const binding = hostScopeBinding(row);
    if (Array.isArray(row.marks)) {
      this.setScope(readHostScope(row));
      this.binding = binding;
    } else if (
      (args.action === "elements" || args.action === "windows") &&
      ok &&
      !hostScopeChanged(this.binding, binding)
    ) {
      // Same observation: a further listing can only add evidence about duplicates.
      const extra = readHostScope(row);
      if (extra.elements || extra.sources || extra.truncated) {
        const sources = extra.sources ?? this.scope.sources;
        const truncated =
          this.scope.truncated || extra.truncated || hostScopeIncomplete({ ...extra, marks: [] });
        this.setScope({
          ...this.scope,
          ...(extra.elements
            ? { elements: mergeElements(this.scope.elements, extra.elements) }
            : {}),
          ...(sources ? { sources } : {}),
          ...(truncated ? { truncated } : {}),
        });
      }
    } else {
      // A command, a refused action or a new observation leaves no trustworthy listing.
      this.setScope({ marks: [] });
      this.binding = binding;
    }
    const steps =
      Array.isArray(args.actions) && args.actions.length
        ? (args.actions as Record<string, unknown>[])
        : [args];
    for (const step of steps) {
      this.history.push({
        action: String(step.action ?? ""),
        target: describeTarget(step),
        ok,
        summary: String(row.error ?? row.summary ?? ""),
      });
    }
    if (this.history.length > 20) this.history.splice(0, this.history.length - 20);
    this.lastWasHost = ok;
    if (this.usedThisStep && !ok && !hostCaptureFailed(args, row)) this.strike();
  }

  /** Marks changed outside the tool loop, e.g. the verifier's screenshot. */
  invalidate(): void {
    this.setScope({ marks: [] });
    this.binding = hostScopeBinding({});
    this.lastWasHost = false;
  }

  beginStep(): void {
    this.usedThisStep = false;
  }

  stop(): void {
    this.disabled = true;
  }

  /** False once this executor has been ruled out for the turn. */
  get usable(): boolean {
    return !this.disabled;
  }

  private strike(): void {
    this.strikes += 1;
    if (this.strikes >= MAX_LOCAL_STRIKES) this.disabled = true;
  }

  private view(plan: string): LocalHostView {
    return {
      task: this.task,
      plan,
      frontWindow: this.frontWindow,
      ...this.scope,
      marks: this.marks,
      history: this.history,
      ...(this.screenSize ? { screenSize: this.screenSize } : {}),
    };
  }

  /** Why the next named control cannot be resolved in the current listing. */
  blocker(plan: string): ReturnType<typeof hostTargetBlocker> {
    return this.marks.length ? hostTargetBlocker(this.view(plan)) : null;
  }

  async next(
    plan: string,
    signal?: AbortSignal,
  ): Promise<{ args: Record<string, unknown> | null; reason: string; ms: number } | null> {
    this.usedThisStep = false;
    if (this.disabled || !this.lastWasHost || this.marks.length === 0) return null;
    if (this.streak >= MAX_LOCAL_STREAK) {
      this.streak = 0;
      return { args: null, reason: "streak limit", ms: 0 };
    }
    const view = this.view(plan);
    if (!this.warm) {
      const shortcut = obviousHostAction(view, pickLocalMarks(view), nextPlanStep(view));
      if (shortcut?.kind !== "act") return null;
      this.streak += 1;
      this.usedThisStep = true;
      return { args: shortcut.args, reason: "shortcut", ms: 0 };
    }
    const epoch = this.epoch;
    const started = performance.now();
    try {
      const { decision, raw, ms } = await askLocalHostModel(
        this.config,
        view,
        signal,
        this.fetchImpl,
      );
      if (epoch !== this.epoch || this.disabled) {
        this.streak = 0;
        return { args: null, reason: "screen changed during the decision", ms };
      }
      if (decision.kind === "handoff") {
        this.streak = 0;
        // Handing back when finished or when the listing is unusable is expected;
        // bad output counts against the model.
        const excused =
          decision.reason === "model handed back" ||
          decision.reason === SCOPE_TRUNCATED ||
          decision.reason.startsWith(SCOPE_AMBIGUOUS);
        if (!excused) this.strike();
        return { args: null, reason: decision.reason, ms };
      }
      this.streak += 1;
      this.usedThisStep = true;
      return { args: decision.args, reason: raw === "shortcut" ? "shortcut" : "local", ms };
    } catch (error) {
      this.strike();
      return {
        args: null,
        reason: error instanceof Error ? error.message : String(error),
        ms: Math.round(performance.now() - started),
      };
    }
  }
}

/** Keep the larger group for each name so two listings of one screen are not double counted. */
function mergeElements(
  before: readonly LocalHostElement[] | undefined,
  after: readonly LocalHostElement[],
): LocalHostElement[] {
  if (!before?.length) return [...after];
  const merged = group(before);
  for (const [key, list] of group(after)) {
    if (list.length >= (merged.get(key)?.length ?? 0)) merged.set(key, list);
  }
  return [...merged.values()].flat();
}
