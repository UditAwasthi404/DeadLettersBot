/**
 * Deterministic host finish check.
 *
 * A final reply is held when the latest capture cannot support it: the last
 * action failed, the page was left, or the reply claims content is missing
 * while the screen still only shows chrome or a different page.
 */

import {
  type ControlOwner,
  type HostEffectEvidence,
  type HostEvidenceRequest,
  type HostTargetIdentity,
  type ModelImage,
  parseHostCapabilities,
  parseHostEffect,
  parseHostIdentity,
  parseHostRevalidation,
  parseHostSources,
  parseObservation,
} from "@agentos/shared";
import type { ToolLogEntry } from "./computer-mode.ts";
import {
  type Interruption,
  type InterruptionState,
  hostResultInterruption,
  isHostReadAction,
  pendingInterruption,
} from "./decision-shadow.ts";
import { finishCapture } from "./host-evidence.ts";
import type { VerificationVerdict } from "./turn-verifier.ts";

const BROWSER_WINDOW = /(chrome|edge|firefox|brave|opera|vivaldi)\s*$/i;
const FAILURE_ADMISSION =
  /\b(couldn'?t|could not|unable|failed|not able|did not|didn't|cannot|can't|not confirmed)\b/i;
const BLANK_CLAIM =
  /\b(black|blank|empty|nothing (?:is |was )?(?:on|visible)|page is (?:black|blank|empty))\b/i;
const ABSENCE_CLAIM =
  /\b(?:no|without|missing|there (?:is|are) no|couldn't find|could not find)\s+([a-z][a-z0-9-]{2,40})/i;
const READ_TASK =
  /\b(read|tell|report|summar|comment|post|result|message|review|what does|how many)\b/i;

const MUTATING = new Set([
  "click",
  "double_click",
  "right_click",
  "scroll",
  "type",
  "key",
  "run",
  "focus",
  "launch",
  "drag",
  "batch",
]);

function lastHost(log: readonly ToolLogEntry[]): ToolLogEntry | undefined {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const entry = log[i];
    if (entry?.name === "HostComputer") return entry;
  }
  return undefined;
}

function lastMutation(log: readonly ToolLogEntry[]): ToolLogEntry | undefined {
  for (let i = log.length - 1; i >= 0; i -= 1) {
    const entry = log[i];
    if (entry?.name !== "HostComputer") continue;
    if (MUTATING.has(String(entry.args?.action ?? ""))) return entry;
  }
  return undefined;
}

function openedUrls(log: readonly ToolLogEntry[]): string {
  return log.map((entry) => String(entry.args?.command ?? entry.args?.url ?? "")).join("\n");
}

function frontWindows(log: readonly ToolLogEntry[]): string[] {
  const found: string[] = [];
  for (const entry of log) {
    const match = entry.result?.match(/frontWindow="([^"]+)"/);
    if (match?.[1]) found.push(match[1]);
  }
  return found;
}

function sitePath(text: string): { host: string; path: string } | null {
  const match = text.match(/(?:https?:\/\/)?(?:www\.)?([a-z0-9.-]+\.[a-z]{2,})(\/[^\s"'<>]*)?/i);
  if (!match?.[1]) return null;
  const path = (match[2] ?? "/").split(/[?#]/)[0] ?? "/";
  const first = path.split("/").filter(Boolean)[0] ?? "";
  return { host: match[1].toLowerCase(), path: first.toLowerCase() };
}

function hold(missing: string, nextStep: string): VerificationVerdict {
  return { done: false, missing: [missing], nextStep };
}

/** Return a failed verdict when the latest host screen cannot support the reply. */
export function hostFinishGuard(input: {
  userPrompt: string;
  proposedReply: string;
  toolLog: readonly ToolLogEntry[];
  screenText?: string;
  frontWindow?: string;
  fresh?: boolean;
  coverage?: string;
}): VerificationVerdict | null {
  const reply = input.proposedReply.trim();
  if (!reply) return null;
  const admitted = FAILURE_ADMISSION.test(reply);
  if (input.fresh === false && !admitted) {
    return hold(
      "The current screen could not be verified.",
      "Inspect the destination again. Do not repeat an input that may already have landed.",
    );
  }
  const last = lastMutation(input.toolLog) ?? lastHost(input.toolLog);
  if (
    last &&
    !admitted &&
    (last.ok === false || last.resultOk === false || last.verified === false)
  ) {
    return hold(
      "The last host action did not succeed.",
      "Inspect the latest screenshot, fix the failed step, and only then answer.",
    );
  }

  const windows = frontWindows(input.toolLog);
  const firstWindow = windows[0] ?? "";
  const latestWindow = input.frontWindow || windows[windows.length - 1] || "";
  if (
    firstWindow &&
    latestWindow &&
    BROWSER_WINDOW.test(firstWindow) &&
    !BROWSER_WINDOW.test(latestWindow) &&
    !admitted
  ) {
    return hold(
      `The screen left the page and is now "${latestWindow}".`,
      "Return to the page you were using, take a screenshot, and read that page.",
    );
  }

  const screen = `${input.screenText ?? ""}\n${last?.result ?? ""}`;
  if (BLANK_CLAIM.test(reply) && screen.replace(/\s+/g, " ").trim().length > 40 && !admitted) {
    return hold(
      "The reply says the page is blank, but the latest screen still has text.",
      "Read the latest screenshot and answer from what is actually visible.",
    );
  }

  const absence = reply.match(ABSENCE_CLAIM);
  if (absence?.[1] && READ_TASK.test(input.userPrompt) && !admitted) {
    const noun = absence[1].toLowerCase();
    const seen = screen.toLowerCase();
    const scrolled = input.toolLog.some(
      (entry) =>
        entry.name === "HostComputer" &&
        String(entry.args?.action ?? "") === "scroll" &&
        entry.verified !== false &&
        entry.ok !== false,
    );
    const limitedClaim = /\b(visible|on screen|in the rows I (?:read|checked)|in view)\b/i.test(reply);
    const incomplete = input.coverage && input.coverage !== "end_reached" && !limitedClaim;
    if (incomplete || (!input.coverage && (seen.includes(noun) || !scrolled || seen.replace(/\s+/g, " ").trim().length < 80))) {
      return hold(
        `The reply says there is no ${noun}, but the latest screen does not show that the content was read.`,
        `Inspect the remaining content or limit the claim about ${noun} to the visible area.`,
      );
    }
  }

  const earlier = sitePath(`${input.userPrompt}\n${openedUrls(input.toolLog)}`);
  const latest = sitePath(screen);
  if (
    earlier &&
    latest &&
    earlier.host === latest.host &&
    earlier.path &&
    latest.path &&
    earlier.path !== latest.path &&
    !input.userPrompt.toLowerCase().includes(latest.path) &&
    !/\b(changed|now on|navigated|opened)\b/i.test(reply) &&
    !admitted
  ) {
    return hold(
      `The latest page is /${latest.path}, not the page the task opened.`,
      "Go back to the page the user asked about and read that page.",
    );
  }

  return null;
}

// ---------------------------------------------------------------- reuse

export type HostFinishGuardInput = Parameters<typeof hostFinishGuard>[0];
export type HostFinishCapture = ReturnType<typeof finishCapture>;
/** A validator verdict ("DONE" passes) or a boolean. Absent means none ran. */
export type HostValidatorOutcome = string | boolean | null | undefined;

export function hostFinishReuseEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.AGENTOS_HOST_REUSE_FINISH === "1";
}

function validatorFailed(outcome: unknown): boolean {
  if (outcome === undefined || outcome === null) return false;
  return outcome !== true && outcome !== "DONE";
}

/** Only the runtime's own quick report may skip completion verification. */
export function canUseQuickReport(input: {
  quickStep: boolean;
  chosenAnswer: boolean;
  callId: string;
  chosenId: string | undefined;
  validator?: HostValidatorOutcome;
}): boolean {
  return (
    input.quickStep &&
    input.chosenAnswer &&
    Boolean(input.chosenId) &&
    input.callId === input.chosenId &&
    !validatorFailed(input.validator)
  );
}

export type HostFinishRefusal =
  | "disabled"
  | "unsupported_peer"
  | "no_observation"
  | "workflow"
  | "approval_pending"
  | "interrupted"
  | "validator_failed"
  | "generic_claim"
  | "unusable_result"
  | "no_effect"
  | "effect_unverified"
  | "incomplete_evidence"
  | "no_identity"
  | "stale_revision"
  | "stale_observation"
  | "ownership_changed"
  | "guard_held"
  | "not_fresh";

/** One desktop result exactly as the transport returned it. Never model output. */
export interface HostFinishRecord {
  args: Record<string, unknown>;
  result: unknown;
  /** Pixels from this same result when they were split off the payload. */
  image?: ModelImage | null;
  /** Task revision the action was dispatched under. */
  revision: number;
  owner: ControlOwner | undefined;
  /** Observation the action was chosen from. */
  previousId?: string;
}

/** Runner state at finish time. */
export interface HostFinishState {
  revision: number;
  observationId: string;
  owner: ControlOwner | undefined;
  /** Latest known control epoch, when the runner tracks one. */
  epoch?: number;
  /** A workflow with its own verification (invoice, skill replay) is active. */
  workflow?: boolean;
  approvalPending?: boolean;
  interruption?: Interruption | InterruptionState | null;
  validator?: HostValidatorOutcome;
  /** "generic" when the reply claims more than the verified effect shows. */
  claim?: "effect" | "generic";
}

export interface HostFinishReuseCheck {
  /** `HostControlStateFrame.capabilities` of the connected desktop. */
  capabilities: readonly string[] | undefined;
  state: HostFinishState;
  guard: Omit<HostFinishGuardInput, "screenText" | "frontWindow" | "fresh" | "coverage">;
  /** The consumer after this check needs pixels. */
  requirePixels?: boolean;
  remainingMs?: number;
  /** Send `evidence` on a read-only host request and return the desktop result. */
  revalidate: (evidence: HostEvidenceRequest) => Promise<unknown>;
  /** Fresh state after the round trip. */
  recheck?: () => HostFinishState | Promise<HostFinishState>;
}

export type HostFinishReuseOutcome =
  | {
      kind: "reuse";
      capture: HostFinishCapture;
      /** The reused desktop result, with its image attached. */
      result: Record<string, unknown>;
      effect: HostEffectEvidence;
      identity: HostTargetIdentity;
    }
  | { kind: "recapture"; reason: HostFinishRefusal; verdict?: VerificationVerdict };

type Candidate = {
  action: string;
  result: Record<string, unknown>;
  capture: HostFinishCapture;
  effect: HostEffectEvidence;
  identity: HostTargetIdentity;
  revision: number;
  owner: ControlOwner | undefined;
};

// A repaint or an acknowledgement is not proof of a defined effect.
const GENERIC_PROOF =
  /^(?:none|unknown|generic|ack|acknowledged|dispatched|issued|spawned|changed|diff|hash|screen|screen_changed|screen_change|screen_diff|hash_changed|pixels_changed|title_changed|foreground_changed|planner|claim)$/;
const INCOMPLETE_SOURCE = new Set(["truncated", "timeout", "failed"]);

function asRow(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function disturbed(row: Record<string, unknown>): boolean {
  return Boolean(
    hostResultInterruption(row) ||
      row.interruption ||
      row.needsConfirmation ||
      row.refused ||
      row.lostAck ||
      row.timedOut ||
      row.stale ||
      row.skipScreenshot ||
      row.blocker ||
      row.duplicate ||
      row.captureFailed ||
      row.postReadFailed ||
      row.pixelEvidence === "failed" ||
      row.batchStopped ||
      (typeof row.error === "string" && row.error.trim()),
  );
}

function candidateFrom(record: HostFinishRecord): Candidate | HostFinishRefusal {
  const row = asRow(record.result);
  if (!row) return "unusable_result";
  if (validatorFailed(row.validator)) return "validator_failed";
  const action = String(record.args.action ?? "");
  if (!action || isHostReadAction(record.args) || Array.isArray(record.args.actions)) {
    return "no_effect";
  }
  // Freshness is only ever proven by a revalidation made at finish time.
  const { revalidated: _earlier, ...result }: Record<string, unknown> = record.image
    ? { ...row, image: record.image }
    : row;
  const capture = finishCapture(result, record.previousId ?? "");
  if (disturbed(row) || !capture.fresh || !capture.id || row.inputIssued === false) {
    return "unusable_result";
  }
  const effect = parseHostEffect(row.effect);
  if (!effect || effect.kind === "read" || (effect.proof && GENERIC_PROOF.test(effect.proof))) {
    return "no_effect";
  }
  if (effect.status !== "verified" || row.verified === false) return "effect_unverified";
  if (!effect.complete || row.textCoverage === "partially_read") return "incomplete_evidence";
  const sources = parseHostSources(row.sources);
  if (sources) {
    if (Object.values(sources).some((status) => INCOMPLETE_SOURCE.has(status))) {
      return "incomplete_evidence";
    }
    if (sources.mask && sources.mask !== "complete" && sources.mask !== "empty") {
      return "incomplete_evidence";
    }
  }
  const parsed = parseObservation(row.observation);
  if (!parsed.ok) return "incomplete_evidence";
  const seen = parsed.value;
  if (
    seen.surface !== "host" ||
    seen.observationId !== capture.id ||
    (seen.coverage.status !== "visible" && seen.coverage.status !== "end_reached") ||
    seen.sensitivity.level !== "none"
  ) {
    return "incomplete_evidence";
  }
  const identity = parseHostIdentity(row.identity);
  if (!identity || !identity.window.trim()) return "no_identity";
  if (row.taskRevision !== record.revision) return "stale_revision";
  return {
    action,
    result,
    capture,
    effect,
    identity,
    revision: record.revision,
    owner: record.owner,
  };
}

function interrupted(value: HostFinishState["interruption"]): boolean {
  if (!value) return false;
  return "kind" in value ? true : pendingInterruption(value) !== null;
}

function stateRefusal(candidate: Candidate, state: HostFinishState): HostFinishRefusal | null {
  if (state.workflow) return "workflow";
  if (state.approvalPending) return "approval_pending";
  if (interrupted(state.interruption)) return "interrupted";
  if (validatorFailed(state.validator)) return "validator_failed";
  if (state.claim !== undefined && state.claim !== "effect") return "generic_claim";
  if (state.revision !== candidate.revision) return "stale_revision";
  if (state.observationId !== candidate.capture.id) return "stale_observation";
  if (candidate.owner !== "bot" || state.owner !== "bot") return "ownership_changed";
  if (state.epoch !== undefined && state.epoch !== candidate.identity.epoch) {
    return "ownership_changed";
  }
  return null;
}

function stillFresh(candidate: Candidate, reply: unknown): boolean {
  const row = asRow(reply);
  if (!row || row.ok !== true || disturbed(row)) return false;
  const proof = parseHostRevalidation(row.revalidated);
  if (!proof?.fresh || proof.observationId !== candidate.capture.id) return false;
  if (row.taskRevision !== undefined && row.taskRevision !== candidate.revision) return false;
  const mask = parseHostSources(row.sources)?.mask;
  if (mask && mask !== "complete" && mask !== "empty" && mask !== "skipped") return false;
  if (row.observation !== undefined) {
    const seen = parseObservation(row.observation);
    if (!seen.ok || seen.value.sensitivity.level !== "none") return false;
  }
  if (row.identity !== undefined) {
    const now = parseHostIdentity(row.identity);
    const was = candidate.identity;
    if (!now || now.window !== was.window || now.epoch !== was.epoch) return false;
    if (now.document !== was.document) return false;
  }
  return true;
}

/**
 * Holds at most one verified post-action observation that may stand in for an
 * ordinary finish inspection. Reuse replaces the capture only; completion
 * verification still runs. Any refusal means: take the usual fresh capture.
 */
export class HostFinishReuse {
  readonly enabled: boolean;
  private held: Candidate | HostFinishRefusal = "no_observation";
  private generation = 0;

  constructor(options: { env?: Record<string, string | undefined> } = {}) {
    this.enabled = hostFinishReuseEnabled(options.env);
  }

  /** Call for every host result. Each one replaces the previous candidate. */
  record(record: HostFinishRecord): void {
    if (!this.enabled) return;
    this.generation += 1;
    this.held = candidateFrom(record);
  }

  /** Call on correction, takeover, pause, resume or disconnect. */
  invalidate(): void {
    this.generation += 1;
    this.held = "no_observation";
  }

  async resolve(check: HostFinishReuseCheck): Promise<HostFinishReuseOutcome> {
    const refuse = (reason: HostFinishRefusal): HostFinishReuseOutcome => ({
      kind: "recapture",
      reason,
    });
    if (!this.enabled) return refuse("disabled");
    const candidate = this.held;
    this.invalidate();
    const generation = this.generation;
    if (!parseHostCapabilities(check.capabilities).includes("revalidate")) {
      return refuse("unsupported_peer");
    }
    if (typeof candidate === "string") return refuse(candidate);
    const early = stateRefusal(candidate, check.state);
    if (early) return refuse(early);
    const { capture, effect, identity, result } = candidate;
    if (check.requirePixels && !capture.image) return refuse("incomplete_evidence");

    const verdict = hostFinishGuard({
      ...check.guard,
      screenText: capture.text,
      frontWindow: capture.window,
      fresh: true,
      ...(capture.coverage ? { coverage: capture.coverage } : {}),
    });
    if (verdict && !verdict.done) return { kind: "recapture", reason: "guard_held", verdict };
    const last = lastHost(check.guard.toolLog);
    if (
      !check.guard.proposedReply.trim() ||
      (last && String(last.args?.action ?? "") !== candidate.action)
    ) {
      return refuse("generic_claim");
    }
    if (check.remainingMs !== undefined && !(check.remainingMs > 0)) return refuse("not_fresh");

    let reply: unknown;
    try {
      reply = await check.revalidate({
        purpose: "effect_check",
        required: ["controls"],
        attachment: false,
        ...(check.remainingMs !== undefined ? { remainingMs: check.remainingMs } : {}),
        revalidate: capture.id,
      });
    } catch {
      return refuse("not_fresh");
    }
    if (generation !== this.generation) return refuse("stale_observation");
    if (!stillFresh(candidate, reply)) return refuse("not_fresh");
    if (check.recheck) {
      let now: HostFinishState;
      try {
        now = await check.recheck();
      } catch {
        return refuse("interrupted");
      }
      if (generation !== this.generation) return refuse("stale_observation");
      const late = stateRefusal(candidate, now);
      if (late) return refuse(late);
    }
    return { kind: "reuse", capture, result, effect, identity };
  }
}
