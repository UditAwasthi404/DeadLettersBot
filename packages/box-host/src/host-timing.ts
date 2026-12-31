/**
 * Turn timing for PC control, from `drainAgent` to the final report.
 *
 * Every host duration comes from one monotonic clock in this process. Desktop
 * durations arrive as elapsed values measured on the desktop's own clock and are
 * never derived from timestamps. Only wall time is a cost; spans are diagnostic.
 */

import { candidateFromSession } from "@agentos/inference";
import type { InferenceSession, InferenceStreamEvent } from "@agentos/inference";
import {
  RUN_TIMING_SPAN_LIMIT,
  RUN_TIMING_VERSION,
  type HostMechanism,
  type RunModelTiming,
  type RunProviderAttempt,
  type RunStepModel,
  type RunTimingOutcome,
  type RunTimingSpan,
  type RunTurnStage,
  type RunTurnTiming,
  parseHostEffect,
  parseHostSources,
  parseRunStepMeasurement,
  parseRunTimingSpan,
  parseRunTurnTiming,
  sanitizeDesktopTelemetry,
  timingCode,
  timingId,
} from "@agentos/shared";
import type { HostStageTiming, InferenceDecisionNote, RunTrace } from "./run-trace.ts";

export type MonotonicClock = () => number;

let lastTick = 0;
/** Milliseconds on this process's monotonic clock. */
export const monotonicNow: MonotonicClock = () => {
  lastTick = Math.max(lastTick, performance.now());
  return lastTick;
};

/** Length of the union of intervals, so overlap is counted once. */
export function unionMs(intervals: readonly (readonly [number, number])[]): number {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const [from, to] of sorted) {
    if (to <= end) continue;
    total += to - Math.max(from, end);
    end = to;
  }
  return total;
}

export interface TimingSignals {
  /** User cancellation of the turn. */
  cancelSignal?: AbortSignal;
  /** The attempt's own signal. A TimeoutError reason counts as a timeout. */
  signal?: AbortSignal;
}

type Row = Record<string, unknown>;
const row = (value: unknown): Row | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Row) : null;

const TIMEOUT_TEXT = /time[d]?[\s_-]?out|deadline|etimedout/i;

function isTimeout(error: unknown): boolean {
  const e = (error ?? {}) as { name?: unknown; code?: unknown; message?: unknown };
  if (e.name === "TimeoutError" || e.name === "HostDecisionTimeoutError") return true;
  if (e.code === "host_decision_timeout" || e.code === "ETIMEDOUT") return true;
  const text = typeof error === "string" ? error : typeof e.message === "string" ? e.message : "";
  return TIMEOUT_TEXT.test(text);
}

export function classifyTimingError(
  error: unknown,
  signals: TimingSignals = {},
): "timeout" | "cancelled" | "failed" {
  if (signals.cancelSignal?.aborted) return "cancelled";
  if (signals.signal?.aborted) return isTimeout(signals.signal.reason) ? "timeout" : "cancelled";
  if (isTimeout(error)) return "timeout";
  const e = (error ?? {}) as { name?: unknown; code?: unknown };
  if (e.name === "AbortError" || e.code === "host_decision_cancelled") return "cancelled";
  return "failed";
}

/* ------------------------------------------------------------ host results */

const HOST_ACTIONS = new Set([
  "screenshot",
  "move",
  "click",
  "double_click",
  "right_click",
  "drag",
  "scroll",
  "type",
  "key",
  "windows",
  "focus",
  "launch",
  "run",
  "wait",
  "elements",
  "read_document",
  "batch",
]);
const READ_ACTIONS = new Set(["screenshot", "elements", "windows", "read_document"]);

function hostAction(value: unknown): string | undefined {
  return typeof value === "string" && HOST_ACTIONS.has(value) ? value : undefined;
}

function unwrap(payload: unknown): Row | null {
  const outer = row(payload);
  if (outer?.trust !== "untrusted_external_data" || typeof outer.content !== "string") return outer;
  const body = outer.content
    .replace(/^\[UNTRUSTED_EXTERNAL_DATA\]\n/, "")
    .replace(/\n\[\/UNTRUSTED_EXTERNAL_DATA\]$/, "");
  try {
    return row(JSON.parse(body));
  } catch {
    return null;
  }
}

type Grounding = { grounding: NonNullable<HostStageTiming["grounding"]>; grounding_tier: 1 | 2 | 3 | 4 };

/** Pointer, wheel and "none" say nothing about grounding, so they stay unmapped. */
const GROUNDING: Partial<Record<HostMechanism, Grounding>> = {
  native: { grounding: "native", grounding_tier: 1 },
  shell: { grounding: "native", grounding_tier: 1 },
  keyboard: { grounding: "native", grounding_tier: 1 },
  cache: { grounding: "cache", grounding_tier: 1 },
  cdp: { grounding: "cdp", grounding_tier: 2 },
  uia: { grounding: "uia", grounding_tier: 3 },
  ocr: { grounding: "ocr", grounding_tier: 4 },
};

export function groundingForMechanism(mechanism: HostMechanism | undefined): Partial<Grounding> {
  return mechanism ? { ...GROUNDING[mechanism] } : {};
}

const INTERRUPTIONS = new Set([
  "stop",
  "takeover",
  "permission_change",
  "disconnected",
  "sensitive_field",
  "correction",
  "stale_revision",
  "uncertain_write",
]);

export function hostOutcome(
  payload: unknown,
  isError = false,
): { outcome: RunTimingOutcome; reason?: string } {
  const r = unwrap(payload);
  if (!r) return { outcome: "failed", reason: isError ? "tool_error" : "empty_result" };
  if (r.stopped === true || r.interruption === "stop") return { outcome: "cancelled", reason: "stopped" };
  if (r.timedOut === true) return { outcome: "timeout", reason: "timeout" };
  if (r.sensitiveGatePaused || r.humanTakeoverRequired || r.skipScreenshot) {
    return { outcome: "rejected", reason: "withheld" };
  }
  if (r.paused === true || r.resumed === true || r.takeover) {
    return { outcome: "rejected", reason: "takeover" };
  }
  if (r.disconnected === true) return { outcome: "failed", reason: "disconnected" };
  if (r.lostAck === true) return { outcome: "failed", reason: "lost_ack" };
  if (typeof r.interruption === "string") {
    return {
      outcome: "rejected",
      reason: INTERRUPTIONS.has(r.interruption) ? r.interruption : "interrupted",
    };
  }
  if (r.refused === true) return { outcome: "rejected", reason: "refused" };
  if (r.needsConfirmation === true) return { outcome: "rejected", reason: "needs_confirmation" };
  if (r.stale === true) return { outcome: "rejected", reason: "stale" };
  if (r.ok === false || isError || (r.ok !== true && r.error)) return { outcome: "failed" };
  return { outcome: "ok" };
}

export interface HostToolOptions {
  /** Host action name. Unknown names are dropped. */
  action?: unknown;
  /** The runner reused a cached action. */
  cacheHit?: boolean;
  isError?: boolean;
  outcome?: RunTimingOutcome;
  reason?: string;
}

/**
 * `noteTool` fields for one host result. Replaces `hostStageTiming`. Grounding
 * comes only from the mechanism the desktop reports; legacy argument-derived
 * `grounding` and inclusive timings are ignored.
 */
export function hostToolTiming(payload: unknown, options: HostToolOptions = {}): HostStageTiming {
  const r = unwrap(payload) ?? {};
  const desktop = sanitizeDesktopTelemetry(r.telemetry);
  const derived = hostOutcome(payload, options.isError);
  const outcome = options.outcome ?? derived.outcome;
  const reason = timingCode(options.reason) ?? desktop?.reason ?? derived.reason;
  const effect = parseHostEffect(r.effect);
  const sources = parseHostSources(r.sources);
  const cacheHit =
    options.cacheHit === true
      ? true
      : desktop?.cache !== undefined
        ? desktop.cache !== "none"
        : options.cacheHit;
  return {
    ...parseRunStepMeasurement({
      timingVersion: RUN_TIMING_VERSION,
      action: hostAction(options.action),
      outcome,
      reason,
      desktopMs: desktop?.totalMs,
      desktop,
      effect,
      sources,
    }),
    ...(desktop?.stages.grab !== undefined ? { capture_ms: desktop.stages.grab } : {}),
    ...(desktop?.stages.uia !== undefined ? { uia_ms: desktop.stages.uia } : {}),
    ...(cacheHit !== undefined ? { cache_hit: cacheHit } : {}),
    ...groundingForMechanism(desktop?.mechanism),
  };
}

/* ------------------------------------------------------------ model identity */

type Identity = { providerId?: string; model?: string; sessionId?: string };
type Attempt = Identity & { sessionId: string; outcome: string; latencyMs: number; errorKind?: string };
type Decision = { attempts?: Attempt[]; responder?: Identity; rankedSessionIds?: string[] };
type Report = Identity & {
  outcome: string;
  timeout?: string;
  firstUsableMs: number | null;
  elapsedMs: number;
  attempts?: Attempt[];
};
type Observable = {
  lastDecision?: Decision | null;
  lastHostDecision?: Report | null;
};

function providerAttempts(attempts: readonly Attempt[] | undefined): RunProviderAttempt[] {
  return (attempts ?? []).map((a) => ({
    sessionId: a.sessionId,
    ...(a.providerId ? { providerId: a.providerId } : {}),
    ...(a.model ? { model: a.model } : {}),
    outcome: a.outcome === "answered" ? "ok" : a.outcome === "timeout" ? "timeout" : "failed",
    latencyMs: a.latencyMs,
    ...(a.errorKind ? { reason: a.errorKind } : {}),
  }));
}

function identityOf(who: Identity | undefined): Identity {
  return {
    ...(who?.providerId ? { providerId: who.providerId } : {}),
    ...(who?.model ? { model: who.model } : {}),
    ...(who?.sessionId ? { sessionId: who.sessionId } : {}),
  };
}

function fromAttempts(attempts: readonly Attempt[] | undefined, who: Identity | undefined) {
  const list = providerAttempts(attempts);
  return {
    ...identityOf(who?.sessionId ? who : attempts?.at(-1)),
    ...(list.length ? { attemptedSessionIds: list.map((a) => a.sessionId), attempts: list } : {}),
  };
}

/** Identity fields from an existing inference decision record. */
export function modelFromDecision(note: InferenceDecisionNote): Partial<RunModelTiming> {
  const sessionId = note.answeredSessionId ?? note.attemptedSessionIds?.at(-1) ?? undefined;
  return {
    ...(note.answeredBy ? { providerId: note.answeredBy } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(note.attemptedSessionIds?.length
      ? { attemptedSessionIds: [...note.attemptedSessionIds] }
      : {}),
    ...(note.role ? { role: note.role } : {}),
    ...(note.requestedProviderId ? { requestedProviderId: note.requestedProviderId } : {}),
    ...(note.requestedModel ? { requestedModel: note.requestedModel } : {}),
    ...(note.resolvedProviderId ? { resolvedProviderId: note.resolvedProviderId } : {}),
    ...(note.resolvedModel ? { resolvedModel: note.resolvedModel } : {}),
    ...(note.settingsSource ? { settingsSource: note.settingsSource } : {}),
    ...(note.fallbackReason ? { fallbackReason: note.fallbackReason } : {}),
  };
}

/* ------------------------------------------------------------ recorder */

export type SpanVerdict = RunTimingOutcome | { outcome: RunTimingOutcome; reason?: string };
const verdict = (v: SpanVerdict | undefined) =>
  v === undefined ? { outcome: "ok" as const } : typeof v === "string" ? { outcome: v } : v;

export interface SpanOptions {
  parent?: TimingSpan;
  reason?: string;
  /** Attach to the next recorded tool. Defaults to true inside a step. */
  forTool?: boolean;
}

export interface MeasureOptions<T> extends SpanOptions, TimingSignals {
  classify?: (value: T) => SpanVerdict;
}

export interface TimingSpan {
  readonly seq: number;
  readonly stage: RunTurnStage;
  elapsedMs(): number;
  child(stage: RunTurnStage, options?: SpanOptions): TimingSpan;
  /** Idempotent. Returns the duration. */
  end(outcome?: RunTimingOutcome, reason?: string): number;
  fail(error: unknown, signals?: TimingSignals): number;
  /** Forget a span for work that never happened. */
  discard(): void;
}

export interface ModelOptions extends SpanOptions, Identity, TimingSignals {
  /** Defaults to false for "local" and true otherwise. */
  streaming?: boolean;
  /** The session about to be called. Its fallback decision supplies the identity used. */
  session?: InferenceSession;
  decision?: InferenceDecisionNote;
}

export interface ModelSpan extends TimingSpan {
  /** Feed each stream event. Usage and empty deltas are ignored. */
  observe(event: { type: string; delta?: string }): void;
  firstToken(): void;
  /** Override the default first usable point (first text or tool call). */
  usable(): void;
  watch<E extends { type: string }>(stream: AsyncIterable<E>): AsyncIterable<E>;
  /** Accept a `HostDecisionReport` from `withHostDecisionDeadline`. */
  report(report: Report): void;
  identify(identity: Identity & { decision?: InferenceDecisionNote }): void;
  /** End using the signals given at start when no explicit outcome applies. */
  settle(outcome?: RunTimingOutcome, reason?: string): number;
}

export interface RoundTrip extends TimingSpan {
  /** The request left the host. Defaults to the span start. */
  sent(): void;
  /** The raw reply arrived. Time until `end` becomes a "receipt" span. */
  received(): void;
  end(payload?: unknown, reason?: string): number;
}

export interface HostTimingOptions {
  clock?: MonotonicClock;
  /** Only labels the start and estimates queue delay. */
  wallNow?: () => number;
  queueMs?: number;
  enqueuedAt?: Date | number | string | null;
  maxSpans?: number;
  /** Make the recorder reachable through `hostTimingFor(runId)`. */
  register?: boolean;
}

interface Entry {
  span: RunTimingSpan;
  start: number;
  open: boolean;
  forTool: boolean;
  close?: (outcome: RunTimingOutcome, reason?: string) => void;
}

interface Trip {
  entry: Entry;
  fields: HostStageTiming;
}

const TURN_LEVEL = new Set<RunTurnStage>(["queue", "setup", "intent", "report"]);
const MAX_QUEUE_MS = 24 * 60 * 60 * 1000;

export class HostTimingRecorder {
  readonly startedAt: string;
  private readonly clock: MonotonicClock;
  private readonly origin: number;
  private readonly wallOrigin: number;
  private readonly maxSpans: number;
  private entries: Entry[] = [];
  private nextSeq = 1;
  private trace: RunTrace | null = null;
  private setup: TimingSpan | null;
  private queueMs: number | undefined;
  private stepIndex: number | undefined;
  private pending: Entry[] = [];
  private trips: Trip[] = [];
  private probe: { entry: Entry; trips: Trip[] } | null = null;
  private finished: { at: number; outcome: RunTimingOutcome; reason?: string } | null = null;

  constructor(
    readonly runId: string,
    options: HostTimingOptions = {},
  ) {
    this.clock = options.clock ?? monotonicNow;
    this.origin = this.clock();
    this.wallOrigin = (options.wallNow ?? Date.now)();
    this.startedAt = new Date(this.wallOrigin).toISOString();
    this.maxSpans = Math.max(0, Math.min(options.maxSpans ?? 500, RUN_TIMING_SPAN_LIMIT));
    if (options.queueMs !== undefined) this.noteQueueDelay(options.queueMs);
    else if (options.enqueuedAt != null) this.noteEnqueuedAt(options.enqueuedAt);
    this.setup = this.start("setup");
  }

  /** Bind to the turn's RunTrace. Its snapshots then carry v2 timing. */
  attach(trace: RunTrace): this {
    this.trace = trace;
    trace.attachTiming(this);
    return this;
  }

  elapsedMs(): number {
    return this.finished?.at ?? Math.max(0, this.clock() - this.origin);
  }

  /** Time left in a turn budget, for `remainingMs` on requests and deadlines. */
  remainingMs(budgetMs: number): number {
    return Math.max(0, Math.round(budgetMs - this.elapsedMs()));
  }

  noteQueueDelay(ms: number): void {
    if (this.queueMs !== undefined || !Number.isFinite(ms) || ms < 0) return;
    this.queueMs = ms;
    this.entries.push({
      span: { seq: this.nextSeq++, stage: "queue", startMs: 0, durationMs: ms, outcome: "ok" },
      start: 0,
      open: false,
      forTool: false,
    });
  }

  /**
   * Estimate queue delay from a server-side enqueue time such as `turns.createdAt`.
   * Both clocks must belong to the backend. Skewed or stale values stay unknown.
   */
  noteEnqueuedAt(at: Date | number | string | null | undefined): void {
    if (at == null) return;
    const then = at instanceof Date ? at.getTime() : typeof at === "string" ? Date.parse(at) : at;
    const delay = this.wallOrigin - then;
    if (Number.isFinite(delay) && delay >= 0 && delay <= MAX_QUEUE_MS) this.noteQueueDelay(delay);
  }

  endSetup(outcome: RunTimingOutcome = "ok", reason?: string): void {
    this.setup?.end(outcome, reason);
    this.setup = null;
  }

  /** Call at the top of each runner loop iteration. Closes setup if still open. */
  beginStep(stepIndex: number): void {
    this.endSetup();
    this.stepIndex = stepIndex;
    this.pending = [];
    this.trips = [];
  }

  private open(stage: RunTurnStage, options: SpanOptions = {}): Entry {
    const start = this.elapsedMs();
    const forTool = options.forTool ?? (this.stepIndex !== undefined && !TURN_LEVEL.has(stage));
    const reason = timingCode(options.reason);
    const entry: Entry = {
      span: {
        seq: this.nextSeq++,
        stage,
        startMs: start,
        durationMs: 0,
        outcome: "ok",
        ...(options.parent ? { parent: options.parent.seq } : {}),
        ...(this.stepIndex !== undefined ? { stepIndex: this.stepIndex } : {}),
        ...(reason ? { reason } : {}),
      },
      start,
      open: true,
      forTool,
    };
    if (this.finished) {
      entry.open = false;
      return entry;
    }
    this.entries.push(entry);
    if (forTool) this.pending.push(entry);
    return entry;
  }

  private close(entry: Entry, outcome: RunTimingOutcome, reason?: string, at = this.elapsedMs()) {
    if (!entry.open) return entry.span.durationMs;
    entry.open = false;
    entry.span.durationMs = Math.max(0, at - entry.start);
    entry.span.outcome = outcome;
    const code = timingCode(reason);
    if (code) entry.span.reason = code;
    return entry.span.durationMs;
  }

  private handle(entry: Entry): TimingSpan {
    const self = this;
    const span: TimingSpan = {
      seq: entry.span.seq,
      stage: entry.span.stage,
      elapsedMs: () => (entry.open ? Math.max(0, self.elapsedMs() - entry.start) : entry.span.durationMs),
      child: (stage, options = {}) => self.start(stage, { forTool: entry.forTool, ...options, parent: span }),
      end: (outcome = "ok", reason) => {
        if (entry.open && entry.close) entry.close(outcome, reason);
        else self.close(entry, outcome, reason);
        return entry.span.durationMs;
      },
      fail: (error, signals) => {
        const outcome = classifyTimingError(error, signals);
        return span.end(outcome, outcome === "failed" ? "error" : outcome);
      },
      discard: () => {
        entry.open = false;
        self.entries = self.entries.filter((e) => e !== entry);
        self.pending = self.pending.filter((e) => e !== entry);
      },
    };
    return span;
  }

  start(stage: RunTurnStage, options: SpanOptions = {}): TimingSpan {
    return this.handle(this.open(stage, options));
  }

  /** Record an interval that just ended and was measured elsewhere in this process. */
  record(
    stage: RunTurnStage,
    durationMs: number,
    options: SpanOptions & { outcome?: RunTimingOutcome } = {},
  ): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const entry = this.open(stage, options);
    const end = entry.start;
    entry.start = Math.max(0, end - durationMs);
    entry.span.startMs = entry.start;
    this.close(entry, options.outcome ?? "ok", options.reason, end);
    entry.span.durationMs = durationMs;
  }

  /** Time an async or sync call. Errors are recorded and rethrown. */
  async measure<T>(stage: RunTurnStage, work: () => T | Promise<T>, options: MeasureOptions<T> = {}): Promise<T> {
    const span = this.start(stage, options);
    try {
      const value = await work();
      this.settleSpan(span, value, options);
      return value;
    } catch (error) {
      span.fail(error, options);
      throw error;
    }
  }

  private settleSpan<T>(span: TimingSpan, value: T, options: MeasureOptions<T>) {
    if (options.classify) {
      const v: { outcome: RunTimingOutcome; reason?: string } = verdict(options.classify(value));
      span.end(v.outcome, v.reason);
    } else if (options.cancelSignal?.aborted || options.signal?.aborted) {
      span.fail(undefined, options);
    } else span.end("ok");
  }

  /** Time `requestApproval`. */
  approval<T extends string | null>(work: () => Promise<T>, signals: TimingSignals = {}): Promise<T> {
    return this.measure("approval", work, {
      ...signals,
      classify: (decision) =>
        decision === "allow_once" || decision === "always_allow"
          ? "ok"
          : decision === "deny"
            ? { outcome: "rejected", reason: "denied" }
            : signals.cancelSignal?.aborted
              ? { outcome: "cancelled", reason: "cancelled" }
              : { outcome: "cancelled", reason: "no_decision" },
    });
  }

  startModel(stage: RunTurnStage, options: ModelOptions = {}): ModelSpan {
    return this.modelSpan(stage, options).span;
  }

  private modelSpan(stage: RunTurnStage, options: ModelOptions) {
    const entry = this.open(stage, options);
    const base = this.handle(entry);
    const streaming = options.streaming ?? stage !== "local";
    const watched: Array<{ session: Observable; decision: unknown; report: unknown }> = [];
    const follow = (session: InferenceSession | undefined) => {
      if (!session) return;
      const s = session as Observable;
      watched.push({ session: s, decision: s.lastDecision ?? null, report: s.lastHostDecision ?? null });
    };
    follow(options.session);
    let explicit: Partial<RunModelTiming> = {
      ...(options.decision ? modelFromDecision(options.decision) : {}),
      ...identityOf(options),
    };
    let ttft: number | undefined;
    let autoUsable: number | undefined;
    let usable: number | undefined;
    let report: Report | undefined;
    let invoked = false;
    const state = { called: true };

    const observe = (event: { type: string; delta?: string }) => {
      if (!streaming || !entry.open) return;
      const text = event.type === "token" && Boolean(event.delta);
      const tool = event.type === "toolCall";
      const thought = event.type === "reasoning" && Boolean(event.delta);
      if (!text && !tool && !thought) return;
      const at = base.elapsedMs();
      ttft ??= at;
      if (text || tool) autoUsable ??= at;
    };
    const watch = async function* <E extends { type: string }>(stream: AsyncIterable<E>) {
      invoked = true;
      for await (const event of stream) {
        observe(event as { type: string; delta?: string });
        yield event;
      }
    };

    const identity = (): { who: Partial<RunModelTiming>; report?: Report } => {
      let fresh = report;
      let decision: Decision | undefined;
      for (const w of watched) {
        const r = w.session.lastHostDecision;
        if (!fresh && r && r !== w.report) fresh = r;
        const d = w.session.lastDecision;
        if (!decision && d && d !== w.decision) decision = d;
      }
      if (fresh?.attempts?.length || fresh?.sessionId) {
        return { who: fromAttempts(fresh.attempts, fresh), report: fresh };
      }
      if (decision) return { who: fromAttempts(decision.attempts, decision.responder), report: fresh };
      const session = options.session;
      if (session && !("lastDecision" in session) && session.providerId !== "deferred") {
        return { who: identityOf(candidateFromSession(session)), report: fresh };
      }
      return { who: {}, report: fresh };
    };

    entry.close = (outcome, reason) => {
      const { who, report: fresh } = identity();
      const duration = this.close(entry, outcome, reason ?? (outcome === "timeout" ? fresh?.timeout : undefined));
      if (!state.called) return;
      const firstUsable =
        usable ?? (outcome === "ok" ? (autoUsable ?? fresh?.firstUsableMs ?? undefined) : undefined);
      entry.span.model = {
        streaming,
        inferenceMs: duration,
        ...(streaming && ttft !== undefined ? { ttftMs: ttft } : {}),
        ...(streaming && firstUsable !== undefined ? { firstUsableMs: firstUsable } : {}),
        ...who,
        ...explicit,
      };
    };

    const span: ModelSpan = {
      ...base,
      observe,
      firstToken: () => {
        if (streaming && entry.open) ttft ??= base.elapsedMs();
      },
      usable: () => {
        if (streaming && entry.open) usable ??= base.elapsedMs();
      },
      watch,
      report: (r) => {
        report = r;
      },
      identify: ({ decision, ...who }) => {
        explicit = { ...explicit, ...(decision ? modelFromDecision(decision) : {}), ...identityOf(who) };
      },
      fail: (error, signals) => {
        const r = (error as { report?: Report } | null)?.report;
        if (r) report = r;
        return base.fail(error, signals ?? options);
      },
      settle: (outcome = "ok", reason) => {
        if (options.cancelSignal?.aborted || options.signal?.aborted) return base.fail(undefined, options);
        const fresh = identity().report;
        if (fresh && (fresh.outcome === "timeout" || fresh.outcome === "cancelled" || fresh.outcome === "failed")) {
          return base.end(fresh.outcome, reason ?? fresh.timeout ?? fresh.outcome);
        }
        return base.end(outcome, reason);
      },
    };
    return { span, entry, follow, state, invoked: () => invoked };
  }

  /** Record a model call from a `HostDecisionReport` alone. */
  recordModelReport(stage: RunTurnStage, report: Report, options: SpanOptions = {}): void {
    const entry = this.open(stage, options);
    const end = entry.start;
    entry.start = Math.max(0, end - report.elapsedMs);
    entry.span.startMs = entry.start;
    const outcome: RunTimingOutcome =
      report.outcome === "completed" || report.outcome === "stopped"
        ? "ok"
        : report.outcome === "timeout" || report.outcome === "cancelled"
          ? report.outcome
          : "failed";
    this.close(entry, outcome, options.reason ?? report.timeout, end);
    entry.span.durationMs = report.elapsedMs;
    entry.span.model = {
      streaming: true,
      inferenceMs: report.elapsedMs,
      ...(outcome === "ok" && report.firstUsableMs != null ? { firstUsableMs: report.firstUsableMs } : {}),
      ...fromAttempts(report.attempts, report),
    };
  }

  /**
   * Time a helper that owns its own stream, such as `interpretRequest` or
   * `verifyTurnCompletion`. Pass the supplied session on to that helper. If the
   * helper never calls the model, a plain span is recorded.
   */
  async measureModel<T, S extends InferenceSession>(
    stage: RunTurnStage,
    options: MeasureOptions<T> & Omit<ModelOptions, "session"> & { session: S },
    work: (session: S, call: ModelSpan) => Promise<T>,
  ): Promise<T> {
    const call = this.modelSpan(stage, options);
    let started = false;
    const wrap = (target: InferenceSession): InferenceSession => {
      const proxy: InferenceSession = new Proxy(target, {
        get(obj, key) {
          const value = Reflect.get(obj, key, obj);
          if (typeof value !== "function") return value;
          if (key === "streamComplete") {
            return (...args: unknown[]): AsyncIterable<InferenceStreamEvent> => {
              started = true;
              return call.span.watch(value.apply(obj, args) as AsyncIterable<InferenceStreamEvent>);
            };
          }
          if (typeof key === "string" && key.startsWith("with")) {
            return (...args: unknown[]) => {
              const derived = value.apply(obj, args);
              if (!derived || derived === obj || typeof derived.streamComplete !== "function") {
                return derived === obj ? proxy : derived;
              }
              call.follow(derived);
              return wrap(derived);
            };
          }
          return value.bind(obj);
        },
      });
      return proxy;
    };
    try {
      const value = await work(wrap(options.session) as S, call.span);
      call.state.called = started || call.invoked();
      if (options.cancelSignal?.aborted || options.signal?.aborted) call.span.fail(undefined, options);
      else {
        const v: { outcome: RunTimingOutcome; reason?: string } = verdict(options.classify?.(value));
        call.span.settle(v.outcome, v.reason);
      }
      return value;
    } catch (error) {
      call.state.called = started || call.invoked();
      call.span.fail(error, options);
      throw error;
    }
  }

  /**
   * Time `LocalHostExecutor.next`. Nonstreaming, so only elapsed time is kept.
   * Results produced without calling the model are not counted as model calls.
   */
  async localAttempt<T extends { args: unknown; reason: string; ms: number } | null>(
    options: TimingSignals & {
      model?: string;
      providerId?: string;
      /** Override detection of whether the model was actually called. */
      called?: (result: NonNullable<T>) => boolean;
    },
    work: () => Promise<T>,
  ): Promise<T> {
    const providerId = options.providerId ?? "ollama";
    const call = this.startModel("local", {
      streaming: false,
      providerId,
      ...(options.model ? { model: options.model, sessionId: `${providerId}:${options.model}@local` } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.cancelSignal ? { cancelSignal: options.cancelSignal } : {}),
    });
    let result: T;
    try {
      result = await work();
    } catch (error) {
      call.fail(error, options);
      throw error;
    }
    if (!result) {
      call.discard();
      return result;
    }
    const text = result.reason ?? "";
    const timedOut = isTimeout(text);
    const errored =
      !result.args && (timedOut || /abort|local model returned|fetch|econn|unable to connect|socket/i.test(text));
    const called = options.called
      ? options.called(result)
      : text !== "shortcut" && (result.args ? true : result.ms > 0 || errored);
    if (!called) {
      call.discard();
      return result;
    }
    if (options.cancelSignal?.aborted || options.signal?.aborted) call.fail(undefined, options);
    else if (result.args) call.end("ok");
    else if (timedOut) call.end("timeout", "timeout");
    else if (errored) call.end("failed", "error");
    else call.end("rejected", "handoff");
    return result;
  }

  /** Begin one host↔desktop request. Call where `roundTripHostComputer` starts. */
  startRoundTrip(args: { action?: unknown } = {}, options: { stage?: RunTurnStage } = {}): RoundTrip {
    const action = hostAction(args.action ?? "screenshot");
    const probe = this.probe;
    const stage = options.stage ?? (action && READ_ACTIONS.has(action) ? "observation" : "dispatch");
    // Inside a finish probe the probe's own span carries the round trip.
    const entry: Entry = probe
      ? probe.entry
      : this.open(stage, { forTool: this.stepIndex !== undefined });
    const began = this.elapsedMs();
    let sentAt = began;
    let receivedAt: number | undefined;
    let done: number | undefined;
    const base = this.handle(entry);

    const finish = (fields: HostStageTiming, reason?: string): number => {
      if (done !== undefined) return done;
      const now = this.elapsedMs();
      const end = receivedAt ?? now;
      done = Math.max(0, end - sentAt);
      const trip: Trip = { entry, fields: { ...fields, roundTripMs: done } };
      entry.span.roundTripMs = (entry.span.roundTripMs ?? 0) + done;
      if (fields.desktopMs !== undefined) {
        entry.span.desktopMs = (entry.span.desktopMs ?? 0) + fields.desktopMs;
      }
      if (probe) probe.trips.push(trip);
      else {
        this.close(entry, fields.outcome ?? "ok", reason ?? fields.reason, end);
        if (entry.forTool) this.trips.push(trip);
      }
      if (receivedAt !== undefined && !this.finished) {
        const receipt = this.open("receipt", { forTool: !probe && entry.forTool });
        receipt.start = receivedAt;
        receipt.span.startMs = receivedAt;
        this.close(receipt, "ok", undefined, now);
      }
      return done;
    };
    return {
      ...base,
      elapsedMs: () => done ?? Math.max(0, this.elapsedMs() - sentAt),
      sent: () => {
        if (done === undefined) sentAt = this.elapsedMs();
      },
      received: () => {
        if (done === undefined) receivedAt ??= this.elapsedMs();
      },
      end: (payload, reason) => finish(hostToolTiming(payload, { action }), reason),
      fail: (error, signals) => {
        const outcome = classifyTimingError(error, signals);
        return finish({ outcome, reason: outcome === "failed" ? "error" : outcome, ...(action ? { action } : {}) });
      },
    };
  }

  /** Wrap a whole request when splitting send and receipt is unnecessary. */
  async roundTrip<T>(
    args: { action?: unknown },
    work: (trip: RoundTrip) => Promise<T>,
    options: { stage?: RunTurnStage } & TimingSignals = {},
  ): Promise<T> {
    const trip = this.startRoundTrip(args, options);
    try {
      const result = await work(trip);
      trip.end(result);
      return result;
    } catch (error) {
      trip.fail(error, options);
      throw error;
    }
  }

  private merge(fields: HostStageTiming, trips: readonly Trip[]): HostStageTiming {
    if (!trips.length) return fields;
    const last = trips.at(-1)?.fields ?? {};
    const seen = [...trips].reverse().find((t) => t.fields.desktop)?.fields;
    const desktopTimes = trips.flatMap((t) => (t.fields.desktopMs !== undefined ? [t.fields.desktopMs] : []));
    // Settled pauses and denials replace the payload, so fall back to what the trip saw.
    const merged: HostStageTiming = { ...fields };
    if (!merged.desktop && seen?.desktop) {
      merged.desktop = seen.desktop;
      if (seen.capture_ms !== undefined) merged.capture_ms = seen.capture_ms;
      if (seen.uia_ms !== undefined) merged.uia_ms = seen.uia_ms;
      if (merged.cache_hit !== true && seen.cache_hit !== undefined) merged.cache_hit = seen.cache_hit;
      Object.assign(merged, groundingForMechanism(seen.desktop.mechanism));
    }
    merged.roundTripMs = trips.reduce((sum, t) => sum + (t.fields.roundTripMs ?? 0), 0);
    if (desktopTimes.length) merged.desktopMs = desktopTimes.reduce((a, b) => a + b, 0);
    if (!merged.action && last.action) merged.action = last.action;
    return merged;
  }

  private toolFields(
    tool: string,
    durationMs: number,
    payload: unknown,
    options: HostToolOptions & { stages?: HostStageTiming },
  ): HostStageTiming {
    const host = tool === "HostComputer";
    const trips = host ? this.trips : [];
    let fields: HostStageTiming;
    if (host) fields = this.merge(hostToolTiming(payload, options), trips);
    else {
      const r = unwrap(payload);
      const failed = options.isError === true || r?.ok === false || Boolean(r?.error);
      const reason = timingCode(options.reason);
      fields = {
        ...options.stages,
        timingVersion: RUN_TIMING_VERSION,
        outcome: options.outcome ?? (failed ? "failed" : "ok"),
        ...(reason ? { reason } : {}),
        ...(options.cacheHit !== undefined ? { cache_hit: options.cacheHit } : {}),
      };
    }
    const spans = this.pending.filter((e) => !e.open);
    const byStage = new Map<RunTurnStage, [number, number][]>();
    for (const e of spans) {
      const list = byStage.get(e.span.stage) ?? [];
      list.push([e.start, e.start + e.span.durationMs]);
      byStage.set(e.span.stage, list);
    }
    const turnStages: Partial<Record<RunTurnStage, number>> = {};
    for (const [stage, list] of byStage) turnStages[stage] = unionMs(list);
    const calls = spans.filter((e) => e.span.model);
    const models: RunStepModel[] = calls.map((e) => ({
      stage: e.span.stage,
      outcome: e.span.outcome,
      ...(e.span.reason ? { reason: e.span.reason } : {}),
      ...(e.span.model as RunModelTiming),
    }));
    const winner = [...models].reverse().find((m) => m.outcome === "ok");
    const { ttft_ms: _stale, ...rest } = fields;
    return {
      ...rest,
      timingVersion: RUN_TIMING_VERSION,
      kind: "tool",
      ...(this.stepIndex !== undefined ? { stepIndex: this.stepIndex } : {}),
      startMs: Math.max(0, this.elapsedMs() - durationMs),
      wallMs: durationMs,
      ...(byStage.size ? { turnStages } : {}),
      ...(turnStages.approval !== undefined ? { approvalMs: turnStages.approval } : {}),
      modelCalls: models.length,
      ...(models.length
        ? {
            models,
            inferenceMs: unionMs(calls.map((e) => [e.start, e.start + e.span.durationMs] as const)),
          }
        : {}),
      ...(winner?.ttftMs !== undefined ? { ttft_ms: winner.ttftMs } : {}),
      ...(winner?.firstUsableMs !== undefined ? { firstUsableMs: winner.firstUsableMs } : {}),
    };
  }

  private commit(tool: string, fields: HostStageTiming, spans: readonly Entry[]): number {
    const seq = this.trace?.nextSeq() ?? 0;
    for (const e of spans) e.span.toolSeq = seq;
    this.trace?.noteTool(tool, fields.wallMs ?? 0, { ...fields, seq });
    return seq;
  }

  /**
   * Drop-in for `trace.noteTool(tool, ms, hostStageTiming(...))`. Consumes the
   * model attempts and round trips recorded since the previous tool. `stages`
   * carries legacy fields for non-host tools only.
   */
  recordTool(
    tool: string,
    durationMs: number,
    payload: unknown,
    options: HostToolOptions & { stages?: HostStageTiming } = {},
  ): number {
    const ms = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
    const fields = this.toolFields(tool, ms, payload, options);
    const used = this.pending.filter((e) => !e.open);
    this.pending = this.pending.filter((e) => e.open);
    if (tool === "HostComputer") this.trips = [];
    return this.commit(tool, fields, used);
  }

  /** Time a private finish probe and record it as its own step. */
  async finishProbe<T>(
    work: () => Promise<T>,
    options: TimingSignals & { action?: string; fresh?: (result: T) => boolean } = {},
  ): Promise<T> {
    const action = hostAction(options.action ?? "screenshot");
    const entry = this.open("finish_probe", { forTool: false });
    const probe = { entry, trips: [] as Trip[] };
    const outer = this.probe;
    this.probe = probe;
    const done = (fields: HostStageTiming) => {
      this.probe = outer;
      const wallMs = this.close(entry, fields.outcome ?? "ok", fields.reason);
      this.commit(
        "HostComputer",
        {
          ...this.merge(fields, probe.trips),
          timingVersion: RUN_TIMING_VERSION,
          kind: "finish_probe",
          ...(this.stepIndex !== undefined ? { stepIndex: this.stepIndex } : {}),
          startMs: entry.start,
          wallMs,
          turnStages: { finish_probe: wallMs },
          modelCalls: 0,
        },
        [entry],
      );
    };
    let result: T;
    try {
      result = await work();
    } catch (error) {
      const outcome = classifyTimingError(error, options);
      done({ outcome, reason: outcome === "failed" ? "error" : outcome, ...(action ? { action } : {}) });
      throw error;
    }
    const fields = hostToolTiming(result, { action });
    if (fields.outcome === "ok" && options.fresh && !options.fresh(result)) {
      done({ ...fields, outcome: "failed", reason: "stale_probe" });
    } else done(fields);
    return result;
  }

  /** Stop the clock. Spans still open take the turn's outcome. Idempotent. */
  finish(outcome: RunTimingOutcome = "ok", reason?: string): RunTurnTiming {
    if (!this.finished) {
      for (const entry of this.entries) {
        if (!entry.open) continue;
        if (entry.span.stage === "setup" && outcome === "ok") this.close(entry, "ok");
        else {
          const left: RunTimingOutcome = outcome === "ok" ? "cancelled" : outcome;
          this.handle(entry).end(left, outcome === "ok" ? "unfinished" : left);
        }
      }
      const code = timingCode(reason);
      this.finished = { at: this.elapsedMs(), outcome, ...(code ? { reason: code } : {}) };
    }
    return this.snapshot();
  }

  allSpans(): RunTimingSpan[] {
    const now = this.elapsedMs();
    return this.entries.flatMap((e) => {
      const span = parseRunTimingSpan(
        e.open ? { ...e.span, durationMs: Math.max(0, now - e.start), outcome: "cancelled", reason: "open" } : e.span,
      );
      return span ? [span] : [];
    });
  }

  snapshot(): RunTurnTiming {
    const wallMs = this.elapsedMs();
    const spans = this.allSpans();
    const inside = spans.filter((s) => s.stage !== "queue");
    const cover = (list: readonly RunTimingSpan[]) =>
      unionMs(list.map((s) => [s.startMs, s.startMs + s.durationMs] as const));
    const of = (stage: RunTurnStage) => inside.filter((s) => s.stage === stage);
    const approval = of("approval");
    const human = of("human_wait");
    const calls = inside.filter((s) => s.model);
    const usable = calls
      .filter((s) => s.outcome === "ok" && s.model?.firstUsableMs !== undefined)
      .map((s) => s.startMs + (s.model?.firstUsableMs ?? 0));
    const sessions = new Set<string>();
    for (const s of calls) {
      for (const id of [...(s.model?.attemptedSessionIds ?? []), s.model?.sessionId]) {
        if (id && timingId(id)) sessions.add(id);
      }
    }
    const dropped = Math.max(0, spans.length - this.maxSpans);
    return parseRunTurnTiming({
      wallMs,
      outcome: this.finished?.outcome,
      reason: this.finished?.reason,
      queueMs: this.queueMs,
      coveredMs: cover(inside),
      approvalMs: approval.length ? cover(approval) : undefined,
      humanWaitMs: human.length ? cover(human) : undefined,
      activeMs: Math.max(0, wallMs - cover([...approval, ...human])),
      modelCalls: calls.length,
      inferenceMs: calls.length ? cover(calls) : undefined,
      firstUsableMs: usable.length ? Math.min(...usable) : undefined,
      sessions: [...sessions],
      spans: spans.slice(0, this.maxSpans),
      droppedSpans: dropped,
    }) as RunTurnTiming;
  }
}

const registry = new Map<string, HostTimingRecorder>();

/** Start timing a turn. Call in `drainAgent` right after dequeue. */
export function startHostTiming(runId: string, options: HostTimingOptions = {}): HostTimingRecorder {
  const recorder = new HostTimingRecorder(runId, options);
  if (options.register) {
    if (registry.size >= 256) {
      const oldest = registry.keys().next().value;
      if (oldest !== undefined) registry.delete(oldest);
    }
    registry.set(runId, recorder);
  }
  return recorder;
}

export function hostTimingFor(runId: string): HostTimingRecorder | undefined {
  return registry.get(runId);
}

/** The registered recorder, or a new one when the turn bypassed `drainAgent`. */
export function ensureHostTiming(runId: string, options: HostTimingOptions = {}): HostTimingRecorder {
  return registry.get(runId) ?? startHostTiming(runId, { ...options, register: true });
}

export function releaseHostTiming(runId: string): void {
  registry.delete(runId);
}
