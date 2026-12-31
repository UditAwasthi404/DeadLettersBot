import type { HostEvidenceKind, HostEvidencePurpose, ToolCall } from "@agentos/shared";
import { isHostReadAction } from "./decision-shadow.ts";

export interface HostModelPin {
  providerId?: string | null;
  model?: string | null;
}

/** grok-4.7 answered PC tool prompts after the short fast-lane and first-output budgets. */
export function slowPinnedHostModel(pin?: HostModelPin | null): boolean {
  const provider = pin?.providerId?.trim().toLowerCase() ?? "";
  const model = pin?.model?.trim() ?? "";
  return provider === "xai" && /^grok-4\.7\b/i.test(model);
}

/** Only the optional PC models get shorter defaults. The main planner keeps its normal budget. */
export function desktopWaits(
  pcOnly: boolean,
  env: Record<string, string | undefined> = process.env,
  pin?: HostModelPin | null,
) {
  const budget = (value: string | undefined, fallback: number) => {
    const ms = Number(value);
    return Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : fallback;
  };
  const slow = pcOnly && slowPinnedHostModel(pin);
  const intent = budget(env.AGENTOS_INTENT_TIMEOUT_MS, pcOnly ? 4_000 : 25_000);
  const action = budget(env.AGENTOS_FAST_HOST_TIMEOUT_MS, slow ? 25_000 : 5_000);
  const verify = budget(env.AGENTOS_VERIFY_TIMEOUT_MS, slow ? 45_000 : pcOnly ? 18_000 : 45_000);
  return {
    intent,
    intentProvider: pcOnly ? Math.min(10_000, Math.ceil(intent / 2)) : 10_000,
    action,
    actionProvider: Math.min(6_000, Math.ceil(action / 2)),
    verify,
    verifyProvider: pcOnly ? Math.min(30_000, Math.ceil(verify / 2)) : 30_000,
  };
}

export type StepDecision =
  | {
      kind: "inspect";
      reason: "resume" | "unconfirmed_input" | "sensitive" | "correction" | "initial_view";
    }
  | { kind: "partial"; reason: "inspection_failed"; message: string }
  | { kind: "replan"; reason: "verifier" | "recovery" | "pinned" | "redirect" }
  | { kind: "normal"; reason: "ready" };

/** One arbitration point shared by shortcuts, cache, local, fast and full model paths. */
export function decideStep(state: {
  protectedHost: boolean;
  resumed: boolean;
  redirected: boolean;
  needsInspection: boolean;
  sensitive: boolean;
  inspectionAttempts: number;
  recovering: boolean;
  verifierHeld: boolean;
  pinned: boolean;
  needsInitialView?: boolean;
}): StepDecision {
  if (state.protectedHost) {
    if (state.needsInspection || state.sensitive) {
      if (state.inspectionAttempts >= 2) {
        return {
          kind: "partial",
          reason: "inspection_failed",
          message:
            "I stopped because I couldn't verify the current screen. Please check the destination before repeating the last action.",
        };
      }
      return { kind: "inspect", reason: state.sensitive ? "sensitive" : "unconfirmed_input" };
    }
    if (state.resumed) return { kind: "inspect", reason: "resume" };
    if (state.redirected) return { kind: "inspect", reason: "correction" };
    if (state.needsInitialView) return { kind: "inspect", reason: "initial_view" };
  }
  if (state.redirected) return { kind: "replan", reason: "redirect" };
  if (state.verifierHeld) return { kind: "replan", reason: "verifier" };
  if (state.recovering) return { kind: "replan", reason: "recovery" };
  if (state.pinned) return { kind: "replan", reason: "pinned" };
  return { kind: "normal", reason: "ready" };
}

/** An old model proposal cannot be rebound to the results of another tool call. */
export function hostProposalConflict(
  args: ToolCall["args"],
  previousHostCalls: number,
): string | null {
  if (previousHostCalls > 0 && !isHostReadAction(args)) {
    return "Inspect the previous result before choosing another control or entering text.";
  }
  if (Array.isArray(args.actions)) {
    for (const item of args.actions) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return "Invalid host batch. Request one action against the latest screen.";
      }
      const step = item as Record<string, unknown>;
      if (isHostReadAction(step)) continue;
      if (args.actions.length > 1) {
        return "Send one input operation per observation. The result already includes a fresh view.";
      }
    }
  }
  return null;
}

// Losing the connection after dispatch does not mean a click, upload or Enter was missed.
const SAFE_BROWSER_READS = new Set([
  "BrowserScreenshot",
  "BrowserExtractContent",
  "BrowserWaitForElement",
]);
const SAFE_COMPUTER_READS = new Set(["snapshot", "screenshot", "tabs", "zoom", "wait"]);
export function canReplayBrowserCall(call: Pick<ToolCall, "name" | "args">): boolean {
  if (call.name !== "Computer") return SAFE_BROWSER_READS.has(call.name);
  return !call.args.actions && SAFE_COMPUTER_READS.has(String(call.args.action));
}

// ---------------------------------------------------------------- budgets

export type HostBudgetPhase = "intent" | "action" | "verify" | "decision";
export type HostWaitKind = "approval" | "human";

/** Injectable monotonic clock and timers. */
export interface HostBudgetClock {
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

const realClock: HostBudgetClock = {
  now: () => performance.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const MAX_MS = 2_147_483_647;
const TEXT_PROBE_MS = 4_000;
const DECISION_MS = 30_000;
const PHASES: readonly HostBudgetPhase[] = ["intent", "action", "verify", "decision"];

export interface HostTurnBudgetOptions {
  /** Whole-turn limit, e.g. BOT_TIME_BUDGET_MS. */
  turnMs: number;
  /** Host-only turns share phase budgets. Others keep per-attempt limits. */
  pcOnly: boolean;
  env?: Record<string, string | undefined>;
  /** Strict bot pin. A grok-4.7 pin gets the longer PC budgets unless env overrides them. */
  pin?: HostModelPin | null;
  /** Explicit limits in ms. These win over env and defaults. */
  overrides?: Partial<Record<HostBudgetPhase | "textProbe", number>>;
  /** Time already spent before this budget was created. */
  elapsedMs?: number;
  /** "turn" (default) is one allowance for the turn; "step" renews it on beginStep. */
  verifyScope?: "turn" | "step";
  /** Exclude approval and human waits from the turn limit. Default false. */
  pauseTurnForWaits?: boolean;
  clock?: HostBudgetClock;
}

export interface HostAttemptOptions {
  /** Extra cap for this attempt. */
  maxMs?: number;
  /** Caller cancellation. */
  signal?: AbortSignal;
}

export interface HostBudgetAttempt {
  readonly phase: HostBudgetPhase;
  /** Allowance computed when the attempt began. */
  readonly timeoutMs: number;
  /** Suggested patience per provider inside a fallback chain. */
  readonly providerTimeoutMs: number;
  /** Aborts with a TimeoutError when the allowance runs out, or on caller cancellation. */
  readonly signal: AbortSignal;
  remainingMs(): number;
  expired(): boolean;
  /** Charge the attempt. Idempotent. Returns charged ms. */
  end(): number;
}

export type HostBudgetOutcome<T> =
  | { status: "ok"; value: T; elapsedMs: number }
  | { status: "timeout" | "cancelled" | "exhausted"; elapsedMs: number }
  | { status: "failed"; error: unknown; elapsedMs: number };

export interface HostBudgetReport {
  wallMs: number;
  activeMs: number;
  approvalWaitMs: number;
  humanWaitMs: number;
  remainingTurnMs: number;
  /** Total charged per phase over the whole turn. */
  phases: Record<HostBudgetPhase, number>;
}

export interface HostEvidenceNeed {
  purpose?: HostEvidencePurpose;
  required?: readonly HostEvidenceKind[];
}

export function needsVisualEvidence(need: HostEvidenceNeed): boolean {
  return need.purpose === "visual" || Boolean(need.required?.includes("pixels"));
}

function validMs(value: unknown): number | undefined {
  const ms = typeof value === "string" ? Number(value) : value;
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 && ms <= MAX_MS ? ms : undefined;
}

const zeroPhases = (): Record<HostBudgetPhase, number> => ({
  intent: 0,
  action: 0,
  verify: 0,
  decision: 0,
});

function timeoutReason(phase: HostBudgetPhase): DOMException {
  return new DOMException(`The ${phase} budget ran out`, "TimeoutError");
}

interface OpenAttempt {
  phase: HostBudgetPhase;
  spent(): number;
  rearm(): void;
  detach(): void;
}

export class HostTurnBudget {
  readonly limits: Readonly<Record<HostBudgetPhase, number>>;
  private readonly clock: HostBudgetClock;
  private readonly startedAt: number;
  private readonly turnMs: number;
  private readonly shared: boolean;
  private readonly verifyScope: "turn" | "step";
  private readonly pauseTurn: boolean;
  private readonly textProbeMs: number;
  private readonly providerCaps: Record<HostBudgetPhase, number>;
  private readonly charged = zeroPhases();
  private readonly totals = zeroPhases();
  private readonly waits: Record<HostWaitKind, number> = { approval: 0, human: 0 };
  private readonly open = new Set<OpenAttempt>();
  private activeWaits: { kind: HostWaitKind }[] = [];
  private waitMark = 0;

  constructor(options: HostTurnBudgetOptions) {
    const env = options.env ?? process.env;
    const base = desktopWaits(options.pcOnly, env, options.pin);
    const pick = (key: HostBudgetPhase | "textProbe", fallback: number) =>
      validMs(options.overrides?.[key]) ?? fallback;
    this.clock = options.clock ?? realClock;
    this.turnMs = Math.max(0, options.turnMs);
    this.startedAt = this.clock.now() - Math.max(0, options.elapsedMs ?? 0);
    this.shared = options.pcOnly;
    this.verifyScope = options.verifyScope ?? "turn";
    this.pauseTurn = options.pauseTurnForWaits === true;
    this.limits = {
      intent: pick("intent", base.intent),
      action: pick("action", base.action),
      verify: pick("verify", base.verify),
      decision: pick("decision", DECISION_MS),
    };
    this.textProbeMs = pick("textProbe", TEXT_PROBE_MS);
    const half = (phase: HostBudgetPhase, cap: number, fallback: number) =>
      options.pcOnly || validMs(options.overrides?.[phase])
        ? Math.min(cap, Math.ceil(this.limits[phase] / 2))
        : fallback;
    this.providerCaps = {
      intent: half("intent", 10_000, base.intentProvider),
      action: Math.min(6_000, Math.ceil(this.limits.action / 2)),
      verify: half("verify", 30_000, base.verifyProvider),
      decision: slowPinnedHostModel(options.pin) ? 25_000 : 12_000,
    };
  }

  private settleWaits(): void {
    const current = this.activeWaits[0];
    if (!current) return;
    const now = this.clock.now();
    this.waits[current.kind] += Math.max(0, now - this.waitMark);
    this.waitMark = now;
  }

  private waitedMs(): number {
    this.settleWaits();
    return this.waits.approval + this.waits.human;
  }

  private wallMs(): number {
    return Math.max(0, this.clock.now() - this.startedAt);
  }

  private activeMs(): number {
    return this.wallMs() - this.waitedMs();
  }

  remainingTurnMs(): number {
    return Math.max(0, this.turnMs - (this.pauseTurn ? this.activeMs() : this.wallMs()));
  }

  expired(): boolean {
    return this.remainingTurnMs() <= 0;
  }

  private phaseLeft(phase: HostBudgetPhase): number {
    if (!this.shared) return this.limits[phase];
    let used = this.charged[phase];
    for (const attempt of this.open) if (attempt.phase === phase) used += attempt.spent();
    return Math.max(0, this.limits[phase] - used);
  }

  /** Time available to the next attempt in this phase. */
  remainingPhaseMs(phase: HostBudgetPhase): number {
    return Math.min(this.phaseLeft(phase), this.remainingTurnMs());
  }

  /** Renew per-step allowances. Call once at the top of each step. */
  beginStep(): void {
    this.resetPhase("action");
    this.resetPhase("decision");
    if (this.verifyScope === "step") this.resetPhase("verify");
  }

  resetPhase(phase: HostBudgetPhase): void {
    for (const attempt of this.open) if (attempt.phase === phase) attempt.detach();
    this.charged[phase] = 0;
  }

  /** Reserve an attempt, or return null when its time is gone. */
  beginAttempt(phase: HostBudgetPhase, options: HostAttemptOptions = {}): HostBudgetAttempt | null {
    const cap = options.maxMs === undefined ? Number.POSITIVE_INFINITY : options.maxMs;
    const timeoutMs = Math.floor(Math.min(this.remainingPhaseMs(phase), cap));
    if (!(timeoutMs > 0)) return null;

    const controller = new AbortController();
    const startActive = this.activeMs();
    let charged: number | null = null;
    let timer: unknown;
    let counted = true;
    const spent = () => charged ?? Math.max(0, this.activeMs() - startActive);
    const remainingMs = () =>
      charged !== null ? 0 : Math.max(0, Math.min(timeoutMs - spent(), this.remainingTurnMs()));
    const clear = () => {
      if (timer !== undefined) this.clock.clearTimer(timer);
      timer = undefined;
    };
    const rearm = () => {
      clear();
      if (charged !== null || controller.signal.aborted) return;
      const phaseLeft = timeoutMs - spent();
      const turnLeft = this.remainingTurnMs();
      if (Math.min(phaseLeft, turnLeft) <= 0) {
        controller.abort(timeoutReason(phase));
        return;
      }
      const waiting = this.activeWaits.length > 0;
      const delay = waiting ? (this.pauseTurn ? null : turnLeft) : Math.min(phaseLeft, turnLeft);
      if (delay !== null) timer = this.clock.setTimer(rearm, Math.min(delay, MAX_MS));
    };
    const onCancel = () => {
      clear();
      controller.abort(options.signal?.reason);
    };
    const entry: OpenAttempt = {
      phase,
      spent,
      rearm,
      detach: () => {
        counted = false;
        this.open.delete(entry);
      },
    };
    this.open.add(entry);
    if (options.signal?.aborted) onCancel();
    else options.signal?.addEventListener("abort", onCancel, { once: true });
    rearm();

    const providerTimeoutMs = Math.max(
      1,
      Math.min(this.providerCaps[phase], this.shared ? Math.ceil(timeoutMs / 2) : timeoutMs),
    );
    return {
      phase,
      timeoutMs,
      providerTimeoutMs,
      signal: controller.signal,
      remainingMs,
      expired: () => {
        if (charged === null && remainingMs() <= 0) rearm();
        return (
          (controller.signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError"
        );
      },
      end: () => {
        if (charged !== null) return charged;
        charged = spent();
        clear();
        options.signal?.removeEventListener("abort", onCancel);
        this.open.delete(entry);
        if (counted) this.charged[phase] += charged;
        this.totals[phase] += charged;
        return charged;
      },
    };
  }

  /** Allowance in ms for the optional text-only verification probe, or 0 to skip it. */
  textProbeAllowance(need: HostEvidenceNeed = {}): number {
    if (this.shared && needsVisualEvidence(need)) return 0;
    return Math.floor(Math.min(this.textProbeMs, this.remainingPhaseMs("verify")));
  }

  beginTextProbe(
    need: HostEvidenceNeed = {},
    options: Omit<HostAttemptOptions, "maxMs"> = {},
  ): HostBudgetAttempt | null {
    const maxMs = this.textProbeAllowance(need);
    return maxMs > 0 ? this.beginAttempt("verify", { ...options, maxMs }) : null;
  }

  /**
   * Run read-only or inference work inside the phase budget. Work that outlives
   * the allowance is abandoned and its result dropped. Never wrap a host write.
   */
  async run<T>(
    phase: HostBudgetPhase,
    work: (attempt: HostBudgetAttempt) => Promise<T>,
    options: HostAttemptOptions = {},
  ): Promise<HostBudgetOutcome<T>> {
    if (options.signal?.aborted) return { status: "cancelled", elapsedMs: 0 };
    const attempt = this.beginAttempt(phase, options);
    if (!attempt) return { status: "exhausted", elapsedMs: 0 };
    const stopped = (): HostBudgetOutcome<T> => ({
      status: options.signal?.aborted ? "cancelled" : "timeout",
      elapsedMs: attempt.end(),
    });
    let onAbort = () => {};
    const aborted = new Promise<"aborted">((resolve) => {
      onAbort = () => resolve("aborted");
      attempt.signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const running = (async () => ({ value: await work(attempt) }))();
      running.catch(() => {});
      const result = await Promise.race([running, aborted]);
      if (result === "aborted" || attempt.expired() || attempt.signal.aborted) return stopped();
      return { status: "ok", value: result.value, elapsedMs: attempt.end() };
    } catch (error) {
      if (attempt.expired() || attempt.signal.aborted) return stopped();
      return { status: "failed", error, elapsedMs: attempt.end() };
    } finally {
      attempt.signal.removeEventListener("abort", onAbort);
      attempt.end();
    }
  }

  /** Start an approval or human wait. Returns the function that ends it. */
  beginWait(kind: HostWaitKind): () => void {
    this.settleWaits();
    if (!this.activeWaits.length) this.waitMark = this.clock.now();
    const wait = { kind };
    this.activeWaits.push(wait);
    for (const attempt of this.open) attempt.rearm();
    return () => {
      if (!this.activeWaits.includes(wait)) return;
      this.settleWaits();
      this.activeWaits = this.activeWaits.filter((item) => item !== wait);
      for (const attempt of this.open) attempt.rearm();
    };
  }

  async duringWait<T>(kind: HostWaitKind, work: () => Promise<T>): Promise<T> {
    const done = this.beginWait(kind);
    try {
      return await work();
    } finally {
      done();
    }
  }

  report(): HostBudgetReport {
    this.settleWaits();
    const phases = zeroPhases();
    for (const phase of PHASES) phases[phase] = this.totals[phase];
    return {
      wallMs: this.wallMs(),
      activeMs: this.activeMs(),
      approvalWaitMs: this.waits.approval,
      humanWaitMs: this.waits.human,
      remainingTurnMs: this.remainingTurnMs(),
      phases,
    };
  }
}

export function createHostTurnBudget(options: HostTurnBudgetOptions): HostTurnBudget {
  return new HostTurnBudget(options);
}

// ---------------------------------------------------------------- routing

export interface HostModelPath {
  id: string;
  /** The path receives and can read pixels. */
  vision: boolean;
  /** Optional fast path (local or lane). Skipped on replans and when its budget is gone. */
  optional?: boolean;
}

/** "truncated" matches `hostTargetBlocker`: the control list was cut short. */
export type HostRouteBlocker = "missing_pixels" | "ambiguous" | "stale" | "truncated";

export interface HostRouteInput<T = unknown, P extends HostModelPath = HostModelPath> {
  /** Result of decideStep for this step. Its safety outcome wins. */
  decision?: StepDecision;
  /** One deterministically resolved, unambiguous target. */
  exactTarget?: T | null;
  blocker?: HostRouteBlocker | null;
  /** Candidate model paths in preference order. */
  paths: readonly P[];
  /** Model paths already attempted for this decision. */
  tried?: readonly string[];
  /** Inspections already spent on this blocker. */
  inspections?: number;
  /** False when another look cannot resolve the ambiguity. Default true. */
  canInspect?: boolean;
  remainingMs?: number;
  optionalRemainingMs?: number;
}

export type HostRoute<T = unknown, P extends HostModelPath = HostModelPath> =
  | { kind: "exact"; target: T }
  | { kind: "model"; path: P }
  | { kind: "inspect"; reason: string }
  | { kind: "ask"; reason: "ambiguous" }
  | {
      kind: "stop";
      reason: "inspection_failed" | "budget" | "model_path_used" | "no_suited_path";
      message?: string;
    };

/** Exact target first, otherwise at most one suited model path per decision. */
export function chooseHostRoute<T = unknown, P extends HostModelPath = HostModelPath>(
  input: HostRouteInput<T, P>,
): HostRoute<T, P> {
  const { decision, blocker } = input;
  const inspections = input.inspections ?? 0;
  if (decision?.kind === "partial") {
    return { kind: "stop", reason: decision.reason, message: decision.message };
  }
  if (input.remainingMs !== undefined && input.remainingMs <= 0) {
    return { kind: "stop", reason: "budget" };
  }
  if (decision?.kind === "inspect") return { kind: "inspect", reason: decision.reason };
  if (blocker === "ambiguous") {
    return input.canInspect !== false && inspections < 1
      ? { kind: "inspect", reason: "ambiguous" }
      : { kind: "ask", reason: "ambiguous" };
  }
  if (blocker === "stale") {
    return input.canInspect !== false && inspections < 2
      ? { kind: "inspect", reason: "stale" }
      : { kind: "stop", reason: "inspection_failed" };
  }
  const replan = decision?.kind === "replan";
  const visual = blocker === "missing_pixels";
  const truncated = blocker === "truncated";
  if (
    !replan &&
    !visual &&
    !truncated &&
    input.exactTarget !== undefined &&
    input.exactTarget !== null
  ) {
    return { kind: "exact", target: input.exactTarget };
  }
  if (input.tried?.length) return { kind: "stop", reason: "model_path_used" };
  const optionalOk =
    !replan &&
    !truncated &&
    (input.optionalRemainingMs === undefined || input.optionalRemainingMs > 0);
  const path = input.paths.find(
    (candidate) => (!visual || candidate.vision) && (optionalOk || !candidate.optional),
  );
  return path ? { kind: "model", path } : { kind: "stop", reason: "no_suited_path" };
}

// ---------------------------------------------------------------- launch

export type RecognizedHostLaunch = { kind: "app"; app: string } | { kind: "url"; url: string };

const LAUNCH_APPS: Record<string, string> = {
  notepad: "Notepad",
  "notepad++": "Notepad++",
  calculator: "Calculator",
  calc: "Calculator",
  "file explorer": "File Explorer",
  "windows explorer": "File Explorer",
  explorer: "File Explorer",
  finder: "Finder",
  settings: "Settings",
  "windows settings": "Settings",
  "system settings": "Settings",
  "control panel": "Control Panel",
  "task manager": "Task Manager",
  paint: "Paint",
  "ms paint": "Paint",
  mspaint: "Paint",
  "snipping tool": "Snipping Tool",
  edge: "Microsoft Edge",
  "microsoft edge": "Microsoft Edge",
  msedge: "Microsoft Edge",
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  firefox: "Firefox",
  "mozilla firefox": "Firefox",
  brave: "Brave",
  opera: "Opera",
  safari: "Safari",
  word: "Microsoft Word",
  "microsoft word": "Microsoft Word",
  "ms word": "Microsoft Word",
  excel: "Microsoft Excel",
  "microsoft excel": "Microsoft Excel",
  "ms excel": "Microsoft Excel",
  powerpoint: "PowerPoint",
  "microsoft powerpoint": "PowerPoint",
  outlook: "Outlook",
  "microsoft outlook": "Outlook",
  onenote: "OneNote",
  teams: "Microsoft Teams",
  "microsoft teams": "Microsoft Teams",
  vscode: "Visual Studio Code",
  "vs code": "Visual Studio Code",
  "visual studio code": "Visual Studio Code",
  "visual studio": "Visual Studio",
  cursor: "Cursor",
  kiro: "Kiro",
  terminal: "Terminal",
  "windows terminal": "Terminal",
  powershell: "PowerShell",
  "command prompt": "Command Prompt",
  cmd: "Command Prompt",
  spotify: "Spotify",
  discord: "Discord",
  slack: "Slack",
  notion: "Notion",
  obsidian: "Obsidian",
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  zoom: "Zoom",
  steam: "Steam",
  obs: "OBS Studio",
  "obs studio": "OBS Studio",
  vlc: "VLC",
  "microsoft store": "Microsoft Store",
};

const MACHINE = "(?:on|in) (?:this|my|the) (?:pc|computer|laptop|machine|desktop)";
const LAUNCH_PREFIX = new RegExp(
  `^(?:${MACHINE} ?[,:]? ?)?(?:(?:please|hey|ok|okay|now|first|just) ?,? )*(?:(?:can|could|would|will) you (?:please )?)?(?:open|launch|start)(?: up)? `,
  "i",
);
const LAUNCH_END = "(?:$|[!?;:,]|\\.(?!\\w)|\\s*(?:>|->|→)| (?:and|then|to|so|with) )";
const LAUNCH_SUFFIX = new RegExp(
  `^(?: (?:desktop )?(?:app|application|browser|program))?(?: ${MACHINE})?(?: (?:for me|please|now|right now))*${LAUNCH_END}`,
  "i",
);
const APP_NAMES = Object.keys(LAUNCH_APPS).sort((a, b) => b.length - a.length);
// Names that usually mean an on-screen control when written with an article.
const CONTROL_LIKE = new Set(["settings", "cursor", "zoom", "word", "teams", "explorer"]);

/**
 * A user instruction that begins by launching a known app or URL. Pass only
 * the user's own prompt, never screen text or model output.
 */
export function recognizeHostLaunch(prompt: string): RecognizedHostLaunch | null {
  const text = prompt.trim().replace(/\s+/g, " ");
  const prefix = LAUNCH_PREFIX.exec(text);
  if (!prefix) return null;
  const rest = text.slice(prefix[0].length);

  const link = /^(https?:\/\/[^\s"'<>`]+)(?=$|[\s,;])/i.exec(rest)?.[1];
  if (link) {
    const url = link.replace(/[.,;:!?)]+$/, "");
    try {
      return new URL(url).hostname ? { kind: "url", url } : null;
    } catch {
      return null;
    }
  }

  const article = /^(?:the|my|a new|new) /i.exec(rest)?.[0] ?? "";
  const body = rest.slice(article.length).toLowerCase();
  for (const name of APP_NAMES) {
    if (!body.startsWith(name)) continue;
    const tail = body.slice(name.length);
    if (tail && !/^[\s.!?;:,>]|^->|^→/.test(tail)) continue;
    if (!LAUNCH_SUFFIX.test(tail)) return null;
    // "open the cursor" or "open zoom" style phrasing is too close to a control.
    if (CONTROL_LIKE.has(name) && /^the /i.test(article) && !/^ (?:desktop )?app/.test(tail)) {
      return null;
    }
    if ((name === "cursor" || name === "zoom") && !/^ (?:desktop )?app/.test(tail)) return null;
    const app = LAUNCH_APPS[name];
    return app ? { kind: "app", app } : null;
  }
  return null;
}

export function isRecognizedHostLaunch(prompt: string): boolean {
  return recognizeHostLaunch(prompt) !== null;
}
