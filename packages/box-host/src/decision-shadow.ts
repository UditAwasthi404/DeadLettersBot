/**
 * Decision API v2 shadow evaluation.
 * Proposed decisions are recorded beside the current tool path and dispatch no extra actions.
 */

import {
  type ActionResult,
  DECISION_API_VERSION,
  type Decision,
  type DecisionApiTask,
  parseActionResult,
  parseDecision,
  parseDecisionApiTask,
} from "@agentos/shared";

export interface FinishProbeEvidence {
  ok?: unknown;
  skipScreenshot?: unknown;
  humanTakeoverRequired?: unknown;
  refused?: unknown;
  lostAck?: unknown;
  elements?: unknown;
  draftText?: unknown;
  error?: unknown;
  blocker?: unknown;
  timedOut?: unknown;
  screenText?: unknown;
  frontWindow?: unknown;
  marks?: unknown;
  observationId?: unknown;
  image?: unknown;
  stale?: unknown;
  paused?: unknown;
  stopped?: unknown;
  resumed?: unknown;
  sensitiveGatePaused?: unknown;
  observation?: unknown;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A finish probe is fresh only when it succeeded and still carries current evidence. */
export function finishProbeIsFresh(probe: unknown, imagePresent = false, previousId = ""): boolean {
  if (!probe || typeof probe !== "object" || Array.isArray(probe)) return false;
  const row = probe as FinishProbeEvidence;
  if (
    row.ok !== true ||
    row.refused ||
    row.lostAck ||
    row.skipScreenshot ||
    row.humanTakeoverRequired
  )
    return false;
  if (typeof row.error === "string" && row.error.trim()) return false;
  if (typeof row.blocker === "string" && row.blocker.trim()) return false;
  if (row.timedOut === true) return false;
  if (row.stale === true || row.paused === true || row.stopped === true) return false;
  if (row.resumed === true || row.sensitiveGatePaused === true) return false;
  const observation = record(row.observation);
  const coverage = record(observation?.coverage)?.status;
  if (coverage === "blocked" || coverage === "unreadable") return false;
  if (record(observation?.sensitivity)?.level === "withheld") return false;
  const hasText = typeof row.screenText === "string" && row.screenText.trim().length > 0;
  const id = row.observationId ?? observation?.observationId;
  if (previousId && id === previousId) return false;
  const hasControls = [row.marks, row.elements, observation?.redactedBlocks].some(
    (items) =>
      Array.isArray(items) &&
      items.some((item) => {
        const control = record(item);
        const label = control?.name ?? control?.text;
        return typeof label === "string" && Boolean(label.trim());
      }),
  );
  // IDs and window titles describe the capture, never its contents.
  return hasText || hasControls || imagePresent || typeof row.draftText === "string";
}

export function createDecisionTask(input: {
  taskId: string;
  runId: string;
  originalRequest: string;
  revision: number;
  destination: DecisionApiTask["destination"];
  remainingTimeMs: number;
  remainingSteps: number;
  corrections?: DecisionApiTask["corrections"];
  destinationSource?: DecisionApiTask["destinationSource"];
  successConditions?: string[];
  forbiddenActions?: string[];
}): DecisionApiTask {
  const tools =
    input.destination.kind === "host"
      ? ["HostComputer"]
      : input.destination.kind === "vm"
        ? ["Computer"]
        : [];
  const task: DecisionApiTask = {
    version: DECISION_API_VERSION,
    taskId: input.taskId,
    runId: input.runId,
    originalRequest: input.originalRequest || "task",
    revision: input.revision,
    destination: input.destination,
    destinationSource: input.destinationSource ?? "explicit",
    allowedScope: { apps: [], domains: [], actions: [], tools },
    successConditions: input.successConditions ?? ["required results verified"],
    forbiddenActions: input.forbiddenActions ?? [],
    corrections: input.corrections ?? [],
    budgets: {
      remainingTimeMs: Math.max(0, input.remainingTimeMs),
      remainingSteps: Math.max(0, input.remainingSteps),
      remainingCostUsd: 0,
    },
  };
  const parsed = parseDecisionApiTask(task);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

export function applyTaskCorrection(
  task: DecisionApiTask,
  text: string,
  rejectedTargets: string[],
  replacement?: string,
): DecisionApiTask {
  const revision = task.revision + 1;
  const corrected = createDecisionTask({
    taskId: task.taskId,
    runId: task.runId,
    originalRequest: task.originalRequest,
    revision,
    destination: task.destination,
    ...(task.destinationSource ? { destinationSource: task.destinationSource } : {}),
    successConditions: task.successConditions,
    forbiddenActions: task.forbiddenActions,
    remainingTimeMs: task.budgets.remainingTimeMs,
    remainingSteps: task.budgets.remainingSteps,
    corrections: [
      ...task.corrections,
      {
        revision,
        text,
        rejectedTargets: rejectedTargets.filter((target) => target.trim()),
        ...(replacement ? { replacement } : {}),
      },
    ],
  });
  return { ...corrected, allowedScope: task.allowedScope, budgets: task.budgets };
}

export type TurnDestinationKind = DecisionApiTask["destination"]["kind"];

export interface TurnDestination {
  kind: TurnDestinationKind;
  source: "explicit" | "legacy_auto";
  hostSurface: "host" | "split" | "neither";
  hostComputerAllowed: boolean;
}

/** Local apps and machine context a legacy prompt must name before a brief may pick the PC. */
const LOCAL_APP_CUE =
  /\b(obs(?: studio)?|kiro|cursor|vs ?code|spotify|slack|discord|calculator|paint|task manager|settings app|powershell|command prompt|windows terminal|file explorer|my laptop|this laptop|on my (?:pc|laptop)|installed app|desktop app)\b/i;
const LOCAL_ACTION_CUE =
  /\b(open|launch|start|stop|click|record|type|close|switch|focus|minimi[sz]e|maximi[sz]e|play|pause|mute|unmute|scroll|save|create|move|rename|copy|paste|take|show|find|read|add)\b/i;

function explicitKind(value: unknown): TurnDestinationKind | null {
  const kind = typeof value === "string" ? value : record(value)?.kind;
  return kind === "chat" || kind === "vm" || kind === "host" ? kind : null;
}

/** Read an explicit destination from a turn input, preferring `destination` over `surface`. */
export function explicitTurnDestination(input: unknown): TurnDestinationKind | null {
  const row = record(input);
  if (!row) return null;
  return explicitKind(row.destination) ?? explicitKind(row.surface);
}

/**
 * Resolve where a turn runs. Legacy auto-routing keeps prompt cues, but a
 * model brief alone cannot move a chat turn onto the PC.
 */
export function resolveTurnDestination(input: {
  prompt: string;
  explicit?: TurnDestinationKind | null;
  routed: "host" | "split" | "neither";
  hostReady: boolean;
  brief?: { kind?: string; surface?: string; onScreen?: boolean; method?: string } | null;
  vmMode?: boolean;
  toolOnly?: boolean;
}): TurnDestination {
  const explicit = input.explicit ?? null;
  if (explicit === "chat") {
    return { kind: "chat", source: "explicit", hostSurface: "neither", hostComputerAllowed: false };
  }
  if (explicit === "vm") {
    return { kind: "vm", source: "explicit", hostSurface: "neither", hostComputerAllowed: false };
  }
  if (explicit === "host") {
    return { kind: "host", source: "explicit", hostSurface: "host", hostComputerAllowed: true };
  }
  let hostSurface = input.toolOnly ? "neither" : input.routed;
  const brief = input.brief;
  if (
    hostSurface === "neither" &&
    !input.toolOnly &&
    input.hostReady &&
    brief &&
    (brief.surface === "host" || brief.surface === "split") &&
    (brief.onScreen === true || brief.method === "command") &&
    brief.kind !== "chat" &&
    brief.kind !== "question" &&
    LOCAL_APP_CUE.test(input.prompt) &&
    LOCAL_ACTION_CUE.test(input.prompt)
  ) {
    hostSurface = brief.surface;
  }
  if (hostSurface !== "neither") {
    return { kind: "host", source: "legacy_auto", hostSurface, hostComputerAllowed: true };
  }
  return {
    kind: input.vmMode ? "vm" : "chat",
    source: "legacy_auto",
    hostSurface: "neither",
    hostComputerAllowed: false,
  };
}

export type InterruptionKind =
  | "stop"
  | "takeover"
  | "permission_change"
  | "disconnected"
  | "sensitive_field"
  | "correction"
  | "stale_revision"
  | "uncertain_write";

export interface InterruptionState {
  stopped?: boolean;
  takeover?: boolean;
  permissionChanged?: boolean;
  disconnected?: boolean;
  sensitiveField?: boolean;
  correctionPending?: boolean;
  decisionRevision?: number;
  taskRevision?: number;
  uncertainWrite?: boolean;
}

export interface Interruption {
  kind: InterruptionKind;
  reason: string;
}

const READ_ACTIONS = new Set(["screenshot", "elements", "windows", "wait"]);

export function isHostReadAction(args: Record<string, unknown>): boolean {
  const action = typeof args.action === "string" ? args.action : "screenshot";
  if (action === "batch" || Array.isArray(args.actions)) {
    const steps = Array.isArray(args.actions) ? args.actions : [];
    return (
      steps.length > 0 && steps.every((step) => READ_ACTIONS.has(String(record(step)?.action)))
    );
  }
  return READ_ACTIONS.has(action);
}

export function isHostInspection(args: Record<string, unknown>): boolean {
  return args.action === "screenshot" || args.action === "elements";
}

/** The interruption that supersedes a pending decision, in priority order. */
export function pendingInterruption(
  state: InterruptionState,
  args?: Record<string, unknown>,
): Interruption | null {
  if (state.stopped) return { kind: "stop", reason: "Host control was stopped." };
  if (state.takeover) {
    return { kind: "takeover", reason: "You have control. The pending action was dropped." };
  }
  if (state.permissionChanged) {
    return {
      kind: "permission_change",
      reason: "Host control permission changed. The pending action was dropped.",
    };
  }
  if (state.disconnected) {
    return {
      kind: "disconnected",
      reason: "The host helper is disconnected. The run is paused until it reconnects.",
    };
  }
  if (state.sensitiveField && !(args && isHostReadAction(args))) {
    return {
      kind: "sensitive_field",
      reason: "A sensitive field needs you. The pending action was dropped.",
    };
  }
  if (state.correctionPending) {
    return {
      kind: "correction",
      reason: "The user corrected the task. The pending action was dropped.",
    };
  }
  if (
    typeof state.decisionRevision === "number" &&
    typeof state.taskRevision === "number" &&
    state.decisionRevision !== state.taskRevision
  ) {
    return {
      kind: "stale_revision",
      reason: "This action was chosen before the latest correction and was dropped.",
    };
  }
  if (state.uncertainWrite && !(args && (isHostReadAction(args) || args.action === "focus"))) {
    return {
      kind: "uncertain_write",
      reason:
        "The last input may have landed. Inspect the destination with a screenshot before any further input.",
    };
  }
  return null;
}

const WRITE_ACTIONS = new Set([
  "click",
  "double_click",
  "right_click",
  "drag",
  "type",
  "key",
  "scroll",
  "run",
  "launch",
]);

export function isHostWriteAction(args: Record<string, unknown>): boolean {
  if (Array.isArray(args.actions)) {
    return args.actions.some((step) => WRITE_ACTIONS.has(String(record(step)?.action)));
  }
  return WRITE_ACTIONS.has(String(args.action ?? ""));
}

function resultText(row: Record<string, unknown>): string {
  return [row.error, row.summary].filter((part) => typeof part === "string").join(" ");
}

export function hostResultDisconnected(result: unknown): boolean {
  const row = record(result);
  if (!row) return false;
  if (row.disconnected === true || row.failureClass === "disconnected") return true;
  if (row.ok !== false) return false;
  return /helper (?:is )?(?:disconnected|failed|exited|not running|stopped)|disconnected helper|host helper.*(?:exit|died|closed)/i.test(
    resultText(row),
  );
}

/** True when a write was sent but its outcome is unknown. */
export function hostWriteUncertain(args: Record<string, unknown>, result: unknown): boolean {
  if (!isHostWriteAction(args)) return false;
  const row = record(result);
  if (!row) return true;
  if (row.inputIssued === false || row.refused === true) return false;
  if (row.timedOut === true || row.lostAck === true || row.failureClass === "timeout") return true;
  if (row.inputIssued === true && row.verified !== true) return true;
  if (hostResultDisconnected(row)) return true;
  if (row.resumed === true || row.paused === true || row.takeover) return true;
  if (row.stopped === true) return true;
  const error = typeof row.error === "string" ? row.error : "";
  return /did not respond|timed out|timeout|unreadable|empty host result|lost acknowledgement/i.test(
    error,
  );
}

/** Whether a host result interrupted the step that produced it. */
export function hostResultInterruption(result: unknown): InterruptionKind | null {
  const row = record(result);
  if (!row) return null;
  if (row.stopped === true) return "stop";
  if (row.sensitiveGatePaused === true || row.humanTakeoverRequired === true) {
    return "sensitive_field";
  }
  if (row.paused === true || row.resumed === true || row.takeover) return "takeover";
  if (hostResultDisconnected(row)) return "disconnected";
  return null;
}

/** Compare the host-control grant seen at turn start with the current one. */
export function hostPermissionChanged(
  before: { enabled: boolean; machineId: string; executionMode?: string } | null,
  now: { enabled: boolean; machineId: string; executionMode?: string } | null,
): boolean {
  if (!before || !now) return false;
  return (
    before.enabled !== now.enabled ||
    before.machineId !== now.machineId ||
    (before.executionMode ?? "") !== (now.executionMode ?? "")
  );
}

/** Tracks an uncertain write until a fresh inspection of the destination succeeds. */
export class HostWriteLedger {
  private uncertain: { window: string; observationId: string } | null = null;

  get needsInspection(): boolean {
    return this.uncertain !== null;
  }

  /** For work checked with commands instead of a screenshot. */
  clear(): void {
    this.uncertain = null;
  }

  requireInspection(args: Record<string, unknown> = {}, observationId = ""): void {
    this.uncertain ??= {
      window: typeof args.expectWindow === "string" ? args.expectWindow : "",
      observationId,
    };
  }

  observe(
    args: Record<string, unknown>,
    result: unknown,
    imagePresent = false,
    before?: { frontWindow: string; observationId: string },
  ): void {
    if (hostWriteUncertain(args, result)) {
      const expectWindow = args.expectWindow ?? (args.action === "type" ? before?.frontWindow : "");
      this.requireInspection({ expectWindow }, before?.observationId);
      return;
    }
    if (!this.uncertain || !isHostInspection(args)) return;
    const row = record(result);
    if (this.uncertain.window && row?.frontWindow !== this.uncertain.window) return;
    if (finishProbeIsFresh(result, imagePresent, this.uncertain.observationId))
      this.uncertain = null;
  }
}

export function shadowDecisionFromToolCall(input: {
  decisionId: string;
  stepId: string;
  revision: number;
  observationId: string;
  toolName: string;
  args: Record<string, unknown>;
  deadline: number;
}): Decision | null {
  if (input.toolName !== "HostComputer" && input.toolName !== "Computer") return null;
  const action = typeof input.args.action === "string" ? input.args.action : "act";
  const mark = input.args.mark;
  const element = typeof input.args.element === "string" ? input.args.element : "";
  const decision: Decision = {
    version: DECISION_API_VERSION,
    decisionId: input.decisionId,
    stepId: input.stepId,
    revision: input.revision,
    operation: {
      kind: action === "wait" ? "wait" : READ_ACTIONS.has(action) ? "read" : "act",
      action,
      args: input.args,
    },
    target:
      typeof mark === "number"
        ? { observationId: input.observationId, kind: "mark", ref: String(mark) }
        : element
          ? { observationId: input.observationId, kind: "control", ref: element }
          : { observationId: input.observationId, kind: "action", ref: action },
    observationId: input.observationId,
    reasonCode: "shadow_proposal",
    expectedResult: `verify ${action}`,
    deadline: input.deadline,
    recovery: "reread",
  };
  const parsed = parseDecision(decision);
  return parsed.ok ? parsed.value : null;
}

export function verifiedActionResult(input: {
  actionId: string;
  decisionId?: string;
  inputIssued: boolean;
  verified: boolean | undefined;
  beforeEvidence: string | null;
  afterEvidence: string | null;
  startedAt: number;
  endedAt: number;
  controlOwner?: ActionResult["controlOwner"];
  failureClass?: ActionResult["failureClass"];
}): ActionResult | null {
  const hasEvidence = Boolean(input.afterEvidence && input.afterEvidence !== input.beforeEvidence);
  const status =
    input.verified === true && hasEvidence
      ? "verified"
      : input.verified === false
        ? "none"
        : "unknown";
  const result: ActionResult = {
    version: DECISION_API_VERSION,
    actionId: input.actionId,
    ...(input.decisionId ? { decisionId: input.decisionId } : {}),
    inputIssued: input.inputIssued,
    observedEffect: {
      status,
      detail: status === "verified" ? "intended effect observed" : "effect not verified",
    },
    beforeEvidence: input.beforeEvidence,
    afterEvidence: input.afterEvidence,
    failureClass: input.failureClass ?? (status === "verified" ? "none" : "unknown"),
    timing: {
      startedAt: input.startedAt,
      endedAt: input.endedAt,
      durationMs: Math.max(0, input.endedAt - input.startedAt),
    },
    controlOwner: input.controlOwner ?? "bot",
  };
  const parsed = parseActionResult(result);
  return parsed.ok ? parsed.value : null;
}
