/**
 * Opt-in bounds for one PC decision: time to first output, idle gaps and a
 * total deadline shared by every fallback attempt.
 */
import type { ModelMessage, TokenUsage, ToolCall } from "@agentos/shared";
import { type InferenceAttempt, candidateFromSession } from "./decision-router.ts";
import type {
  InferencePurpose,
  InferenceSession,
  InferenceStreamEvent,
  InferenceTool,
} from "./session.ts";
import { type StreamWatch, withStreamWatch } from "./stream.ts";

export const HOST_DECISION_DEFAULTS = {
  firstOutputMs: 12_000,
  idleMs: 8_000,
  totalMs: 30_000,
} as const;

/** Injectable monotonic clock and timers. */
export interface HostDecisionClock {
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export interface HostDecisionDeadlineOptions {
  /** Remaining turn or phase time. A function is read at the start of each call. */
  remainingMs?: number | (() => number);
  /** Per attempt, until the first usable output (text or a complete tool call). Default 12000. */
  firstOutputMs?: number;
  /** Longest gap between outputs. Default 8000. */
  idleMs?: number;
  /** Whole decision across fallback attempts. Default 30000. */
  totalMs?: number;
  /** Called once per call, however it ends. */
  onReport?: (report: HostDecisionReport) => void;
  clock?: HostDecisionClock;
}

export type HostDecisionTimeoutReason = "first_output" | "idle" | "total" | "budget";
export type HostDecisionOutcome = "completed" | "timeout" | "cancelled" | "failed" | "stopped";

export interface HostDecisionReport {
  /** `stopped` means the consumer left the stream early. */
  outcome: HostDecisionOutcome;
  timeout?: HostDecisionTimeoutReason;
  /** From the start of the decision to the first text or complete tool call. */
  firstUsableMs: number | null;
  elapsedMs: number;
  /** Effective total limit for this call. */
  limitMs: number;
  /** The session that produced output. Absent when none did. */
  providerId?: string;
  model?: string;
  sessionId?: string;
  attempts: InferenceAttempt[];
  discardedToolCalls: number;
  usage?: TokenUsage;
}

export interface HostDecisionSession extends InferenceSession {
  /** Report of the most recent finished call. */
  readonly lastHostDecision: HostDecisionReport | null;
}

/** Named TimeoutError so generic classifiers recognize it. */
export class HostDecisionTimeoutError extends Error {
  override readonly name = "TimeoutError";
  readonly code = "host_decision_timeout";
  partialOutput = false;
  discardedToolCalls = 0;
  report?: HostDecisionReport;

  constructor(
    readonly reason: HostDecisionTimeoutReason,
    readonly limitMs: number,
    providerId?: string,
  ) {
    const who = providerId ? `${providerId}: ` : "";
    const what = {
      first_output: "no output",
      idle: "output stalled",
      total: "decision deadline reached",
      budget: "remaining time exhausted",
    }[reason];
    super(`${who}${what} after ${Math.round(limitMs)}ms (timeout)`);
  }
}

/** The caller cancelled. Named AbortError so it is never retried or penalized. */
export class HostDecisionCancelledError extends Error {
  override readonly name = "AbortError";
  readonly code = "host_decision_cancelled";
  report?: HostDecisionReport;

  constructor(reason?: unknown) {
    super(reason instanceof Error ? reason.message : "Host decision cancelled", { cause: reason });
  }
}

export function hostDecisionFailure(error: unknown): "timeout" | "cancelled" | "failed" {
  if (error instanceof HostDecisionTimeoutError) return "timeout";
  if (error instanceof HostDecisionCancelledError) return "cancelled";
  return "failed";
}

const realClock: HostDecisionClock = {
  now: () => performance.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const MAX_TIMER_MS = 2_147_483_647;

function limit(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.min(value, MAX_TIMER_MS)
    : fallback;
}

function abortFailure(signal: AbortSignal, limitMs: number): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof HostDecisionTimeoutError) return reason;
  if ((reason as { name?: unknown } | undefined)?.name === "TimeoutError") {
    return new HostDecisionTimeoutError("budget", limitMs);
  }
  return new HostDecisionCancelledError(reason);
}

export interface HostResponder {
  sessionId: string;
  providerId: string;
  model?: string;
}

/** Bookkeeping for one bounded call. */
export class HostDecisionRun {
  readonly clock: HostDecisionClock;
  readonly startedAt: number;
  readonly firstOutputMs: number;
  readonly explicitFirstOutput: boolean;
  readonly idleMs: number;
  readonly totalMs: number;
  readonly totalReason: "total" | "budget";
  attempts: InferenceAttempt[] = [];
  firstUsableMs: number | null = null;
  responder: HostResponder | undefined;
  discardedToolCalls = 0;
  usage: TokenUsage | undefined;
  /** Tool calls currently held by unfinished attempts. */
  held = 0;

  constructor(
    private readonly options: HostDecisionDeadlineOptions,
    readonly signal: AbortSignal | undefined,
  ) {
    this.clock = options.clock ?? realClock;
    this.startedAt = this.clock.now();
    this.firstOutputMs = limit(options.firstOutputMs, HOST_DECISION_DEFAULTS.firstOutputMs);
    this.explicitFirstOutput = limit(options.firstOutputMs, 0) > 0;
    this.idleMs = limit(options.idleMs, HOST_DECISION_DEFAULTS.idleMs);
    const total = limit(options.totalMs, HOST_DECISION_DEFAULTS.totalMs);
    const raw =
      typeof options.remainingMs === "function" ? options.remainingMs() : options.remainingMs;
    const remaining = raw === undefined ? Number.POSITIVE_INFINITY : Number.isNaN(raw) ? 0 : raw;
    this.totalMs = Math.max(0, Math.min(total, remaining));
    this.totalReason = remaining < total ? "budget" : "total";
  }

  elapsed(): number {
    return Math.max(0, this.clock.now() - this.startedAt);
  }

  remaining(): number {
    return this.totalMs - this.elapsed();
  }

  /** Throws when the caller cancelled or the decision is out of time. */
  check(providerId?: string): void {
    if (this.signal?.aborted) throw abortFailure(this.signal, this.totalMs);
    if (this.remaining() <= 0) {
      throw new HostDecisionTimeoutError(this.totalReason, this.totalMs, providerId);
    }
  }

  finish(outcome: HostDecisionOutcome, error?: unknown): HostDecisionReport {
    const report: HostDecisionReport = {
      outcome,
      ...(error instanceof HostDecisionTimeoutError ? { timeout: error.reason } : {}),
      firstUsableMs: this.firstUsableMs,
      elapsedMs: this.elapsed(),
      limitMs: this.totalMs,
      ...(this.responder ?? {}),
      attempts: this.attempts.map((attempt) => ({ ...attempt })),
      discardedToolCalls: this.discardedToolCalls,
      ...(this.usage ? { usage: this.usage } : {}),
    };
    if (error instanceof HostDecisionTimeoutError || error instanceof HostDecisionCancelledError) {
      error.report = report;
    }
    try {
      this.options.onReport?.(report);
    } catch {
      // Reporting must not change the decision.
    }
    return report;
  }
}

/** Runs a bounded decision body and reports exactly once. */
export async function* runHostDecision(
  options: HostDecisionDeadlineOptions,
  signal: AbortSignal | undefined,
  body: (run: HostDecisionRun) => AsyncIterable<InferenceStreamEvent>,
  store?: (report: HostDecisionReport) => void,
): AsyncGenerator<InferenceStreamEvent> {
  const run = new HostDecisionRun(options, signal);
  let outcome: HostDecisionOutcome = "stopped";
  let failure: unknown;
  try {
    run.check();
    yield* body(run);
    outcome = "completed";
  } catch (error) {
    failure = signal?.aborted ? abortFailure(signal, run.totalMs) : error;
    outcome = hostDecisionFailure(failure);
    throw failure;
  } finally {
    if (outcome === "stopped" && signal?.aborted) {
      failure = abortFailure(signal, run.totalMs);
      outcome = hostDecisionFailure(failure);
    }
    const report = run.finish(outcome, failure);
    store?.(report);
  }
}

// Keyed by the per-attempt signal, which wrappers forward even across awaits.
const adoptable = new WeakMap<AbortSignal, () => HostDecisionRun | undefined>();

/** Join the bounded decision that issued this signal, if any. */
export function adoptHostDecision(signal: AbortSignal | undefined): HostDecisionRun | undefined {
  return signal ? adoptable.get(signal)?.() : undefined;
}

function completeToolCall(value: unknown): ToolCall | null {
  if (!value || typeof value !== "object") return null;
  const call = value as Partial<ToolCall>;
  const args: unknown = call.args;
  if (typeof call.name !== "string" || !call.name.trim()) return null;
  if (!args || typeof args !== "object" || Array.isArray(args)) return null;
  return call as ToolCall;
}

export interface HostAttemptState {
  /** Output was produced, so another provider must not continue this response. */
  committed: boolean;
}

/**
 * One bounded provider attempt. Text streams through; tool calls and anything
 * after them are released only when the attempt completes.
 */
export async function* hostAttempt(
  run: HostDecisionRun,
  session: InferenceSession,
  who: HostResponder,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
  state: HostAttemptState,
  config: {
    firstOutputMs: number;
    requireAnswer: boolean;
    onCommit: () => void;
    /** A nested chain enforces the phase limits itself. */
    delegated?: () => boolean;
    adopt?: (run: HostDecisionRun) => boolean;
  },
): AsyncGenerator<InferenceStreamEvent> {
  const { clock } = run;
  run.check(who.providerId);
  const controller = new AbortController();
  const attemptStart = clock.now();
  // Set by the first usable output; from then on the idle limit applies.
  let progressed = false;
  let idleSpent = 0;
  let waitStart: number | null = null;
  let rearm = () => {};

  const progress = () => {
    progressed = true;
    idleSpent = 0;
    if (waitStart !== null) {
      waitStart = clock.now();
      rearm();
    }
  };
  const watch: StreamWatch = {
    signal: controller.signal,
    openToolInputs: 0,
    toolProgress: () => {
      if (progressed && !controller.signal.aborted) progress();
    },
  };
  const adopt = config.adopt;
  if (adopt) {
    adoptable.set(controller.signal, () => {
      if (!adopt(run)) return undefined;
      rearm();
      return run;
    });
  }

  const current = (): { left: number; error: () => HostDecisionTimeoutError } => {
    const now = clock.now();
    const phaseLeft = progressed
      ? run.idleMs - idleSpent - (waitStart === null ? 0 : now - waitStart)
      : config.firstOutputMs - (now - attemptStart);
    const totalLeft = run.remaining();
    if (totalLeft <= phaseLeft || config.delegated?.()) {
      return {
        left: totalLeft,
        error: () => new HostDecisionTimeoutError(run.totalReason, run.totalMs, who.providerId),
      };
    }
    return {
      left: phaseLeft,
      error: () =>
        progressed
          ? new HostDecisionTimeoutError("idle", run.idleMs, who.providerId)
          : new HostDecisionTimeoutError("first_output", config.firstOutputMs, who.providerId),
    };
  };

  const next = async (iter: AsyncIterator<InferenceStreamEvent>) => {
    run.check(who.providerId);
    waitStart = clock.now();
    let timer: unknown;
    let onAbort = () => {};
    const stopped = new Promise<never>((_, reject) => {
      onAbort = () => {
        try {
          run.check(who.providerId);
        } catch (error) {
          reject(error);
        }
      };
      rearm = () => {
        if (timer !== undefined) clock.clearTimer(timer);
        const bound = current();
        timer = clock.setTimer(() => reject(bound.error()), Math.max(0, bound.left));
      };
    });
    stopped.catch(() => {});
    run.signal?.addEventListener("abort", onAbort, { once: true });
    rearm();
    try {
      const pending = Promise.resolve(withStreamWatch(watch, () => iter.next()));
      pending.catch(() => {});
      const result = await Promise.race([pending, stopped]);
      run.check(who.providerId);
      const bound = current();
      if (bound.left <= 0) throw bound.error();
      return result;
    } finally {
      clock.clearTimer(timer);
      run.signal?.removeEventListener("abort", onAbort);
      if (progressed && waitStart !== null) idleSpent += clock.now() - waitStart;
      waitStart = null;
      rearm = () => {};
    }
  };

  const usable = () => {
    progress();
    run.firstUsableMs ??= run.elapsed();
    if (state.committed) return;
    if (config.delegated?.()) {
      state.committed = true;
      return;
    }
    state.committed = true;
    run.responder = who;
    config.onCommit();
  };

  let iter: AsyncIterator<InferenceStreamEvent> | undefined;
  let ended = false;
  let completed = false;
  let heldCalls = 0;
  const hold = () => {
    heldCalls += 1;
    run.held += 1;
  };
  const lead: InferenceStreamEvent[] = [];
  const tail: InferenceStreamEvent[] = [];

  function* emit(event: InferenceStreamEvent): Generator<InferenceStreamEvent> {
    if (heldCalls > 0 || event.type === "toolCall") {
      if (event.type === "toolCall") hold();
      tail.push(event);
      return;
    }
    yield event;
  }

  try {
    iter = withStreamWatch(watch, () =>
      session.streamComplete(messages, tools, controller.signal)[Symbol.asyncIterator](),
    );
    for (;;) {
      const step = await next(iter);
      if (step.done) {
        ended = true;
        break;
      }
      const event = step.value;
      if (!event || typeof event !== "object") continue;
      if (event.type === "usage") {
        run.usage = event.usage;
        if (state.committed) yield* emit(event);
        else lead.push(event);
        continue;
      }
      if (event.type === "token" || event.type === "reasoning") {
        if (typeof event.delta !== "string" || !event.delta) continue;
        if (event.type === "token" && event.delta.trim()) usable();
        else if (!progressed) {
          // Reasoning and whitespace wait here, so a provider that never
          // produces usable output can still hand over to the next one.
          lead.push(event);
          continue;
        } else progress();
        yield* lead.splice(0);
        yield* emit(event);
        continue;
      }
      if (event.type === "toolCall") {
        const toolCall = completeToolCall(event.toolCall);
        if (!toolCall) {
          hold();
          throw new Error(`${who.providerId} returned an incomplete tool call`);
        }
        usable();
        yield* lead.splice(0);
        yield* emit(event);
      }
      // Any other event is a keepalive and is dropped.
    }
    if (!state.committed) {
      if (config.requireAnswer) {
        throw new Error(`${who.providerId} returned no text or tool call`);
      }
      yield* lead.splice(0);
    }
    completed = true;
    run.held -= heldCalls;
    for (const event of tail) {
      if (run.signal?.aborted) run.check(who.providerId);
      yield event;
    }
  } catch (error) {
    if (config.delegated?.()) {
      // The nested chain may not have unwound yet.
      run.discardedToolCalls += run.held;
      run.held = 0;
      if (error instanceof HostDecisionTimeoutError) {
        error.partialOutput ||= run.firstUsableMs !== null;
        error.discardedToolCalls = run.discardedToolCalls;
      }
      if (!ended) controller.abort(error);
      throw error;
    }
    if (!completed) {
      run.discardedToolCalls += Math.min(heldCalls, run.held) + watch.openToolInputs;
      run.held = Math.max(0, run.held - heldCalls);
    }
    if (error instanceof HostDecisionTimeoutError) {
      error.partialOutput = state.committed;
      error.discardedToolCalls = run.discardedToolCalls;
    }
    if (!ended) controller.abort(error);
    throw error;
  } finally {
    if (!ended) {
      if (!controller.signal.aborted) {
        if (!completed && !config.delegated?.()) {
          run.discardedToolCalls += heldCalls + watch.openToolInputs;
          run.held = Math.max(0, run.held - heldCalls);
        }
        controller.abort();
      }
      // A provider ignoring abort may never settle; do not wait for it.
      try {
        void Promise.resolve(iter?.return?.()).catch(() => {});
      } catch {
        // Already abandoned.
      }
    }
  }
}

/** Bounds any single session that has no fallback chain. */
export class BoundedSession implements HostDecisionSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  readonly model?: string;
  readonly sessionId?: string;
  lastHostDecision: HostDecisionReport | null = null;

  constructor(
    private readonly inner: InferenceSession,
    private readonly options: HostDecisionDeadlineOptions,
  ) {
    this.purpose = inner.purpose;
    this.providerId = inner.providerId;
    const model = candidateFromSession(inner).model;
    if (model) this.model = model;
    if (inner.sessionId) this.sessionId = inner.sessionId;
  }

  unwrap(): InferenceSession {
    return this.inner;
  }

  streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
    signal?: AbortSignal,
  ): AsyncIterable<InferenceStreamEvent> {
    return runHostDecision(
      this.options,
      signal,
      (run) => this.body(run, messages, tools),
      (report) => {
        this.lastHostDecision = report;
      },
    );
  }

  private async *body(
    run: HostDecisionRun,
    messages: ModelMessage[],
    tools: InferenceTool[] | undefined,
  ): AsyncGenerator<InferenceStreamEvent> {
    const { sessionId, providerId, model } = candidateFromSession(this.inner);
    const who: HostResponder = { sessionId, providerId, ...(model ? { model } : {}) };
    const state = { committed: false };
    let attempt: InferenceAttempt | undefined;
    let adopted = false;
    try {
      yield* hostAttempt(run, this.inner, who, messages, tools, state, {
        firstOutputMs: run.firstOutputMs,
        requireAnswer: false,
        delegated: () => adopted,
        adopt: () => {
          if (adopted || state.committed) return false;
          adopted = true;
          return true;
        },
        onCommit: () => {
          attempt = { ...who, outcome: "answered", latencyMs: run.elapsed() };
          run.attempts.push(attempt);
          // A lazily created chain hides which provider answered.
          if (providerId === "deferred") run.responder = undefined;
        },
      });
    } catch (error) {
      const failure = run.signal?.aborted ? "cancelled" : hostDecisionFailure(error);
      if (failure !== "cancelled" && !adopted) {
        const outcome = failure === "timeout" ? "timeout" : "failed";
        const kind = failure === "timeout" ? { errorKind: "timeout" as const } : {};
        if (attempt) Object.assign(attempt, { outcome, ...kind });
        else run.attempts.push({ ...who, outcome, latencyMs: run.elapsed(), ...kind });
      }
      throw error;
    }
  }
}
