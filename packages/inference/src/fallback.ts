/**
 * Provider fallback: primary → secondary → tertiary on rate limit / error
 * (ARCHITECTURE.md §6). Each streamComplete call re-ranks the chain with the
 * pre-flight Decision API before any network request.
 */
import type { ModelMessage } from "@agentos/shared";
import {
  type IdentifiedDecisionCandidate,
  type InferenceAttempt,
  type InferenceResponder,
  type InferenceRouteDecision,
  benchProvider,
  candidateFromSession,
  decideInferenceRoute,
  emitInferenceDecision,
  identifyCandidates,
  inferenceDecisionNow,
  providerCooldownUntil,
  recordProviderFailure,
  recordProviderSuccess,
  resetDecisionState,
} from "./decision-router.ts";
import {
  BoundedSession,
  type HostAttemptState,
  type HostDecisionDeadlineOptions,
  type HostDecisionReport,
  type HostDecisionRun,
  type HostDecisionSession,
  HostDecisionTimeoutError,
  adoptHostDecision,
  hostAttempt,
  runHostDecision,
} from "./host-deadline.ts";
import { MissingApiKeyError, canonicalProviderId } from "./provider-spec.ts";
import {
  type InferenceRole,
  type RoleRouteOptions,
  providersForRole,
  resolveRoleRoute,
} from "./role-router.ts";
import {
  type InferencePurpose,
  type InferenceSession,
  type InferenceSessionOptions,
  type InferenceStreamEvent,
  type InferenceTool,
  type ProviderFactory,
  inferenceSessionId,
} from "./session.ts";

export { classifyInferenceError, isRetryableInferenceError } from "./decision-router.ts";
export type { ClassifiedInferenceError, InferenceErrorKind } from "./decision-router.ts";
export {
  HOST_DECISION_DEFAULTS,
  HostDecisionCancelledError,
  HostDecisionTimeoutError,
  hostDecisionFailure,
} from "./host-deadline.ts";
export type {
  HostDecisionClock,
  HostDecisionDeadlineOptions,
  HostDecisionOutcome,
  HostDecisionReport,
  HostDecisionSession,
  HostDecisionTimeoutReason,
} from "./host-deadline.ts";

interface HostBinding {
  options: HostDecisionDeadlineOptions;
  report: HostDecisionReport | null;
  source: FallbackSession;
}

/** How long a provider may stay silent before the next one in the chain is tried. */
export function defaultFirstEventTimeoutMs(
  env: Record<string, string | undefined> = process.env,
  purpose: InferencePurpose = "main",
) {
  const configured = Number(env.INFERENCE_FIRST_EVENT_TIMEOUT_MS);
  if (Number.isFinite(configured) && configured > 0) return configured;
  return purpose === "executor" ? 12_000 : 60_000;
}

function defaultBenchMs(env: Record<string, string | undefined> = process.env) {
  const configured = Number(env.INFERENCE_SILENT_BENCH_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : 30 * 60_000;
}

class SilentProviderError extends Error {}

export function resetBenchedProviders() {
  resetDecisionState();
}

/** No session in the chain can take this request. */
export class NoEligibleInferenceSessionError extends Error {
  override readonly name = "NoEligibleInferenceSessionError";
  readonly code = "no_eligible_session";
  readonly decision: InferenceRouteDecision;

  constructor(decision: InferenceRouteDecision) {
    super(decision.unavailableReason ?? "No eligible inference session for this request.");
    this.decision = decision;
  }
}

interface ChainEntry {
  session: InferenceSession;
  candidate: IdentifiedDecisionCandidate;
}

/** Hold accounting until there is something to deliver. An empty provider
 * response can still fall through because no output has reached the caller. */
async function* requireAnswer(
  stream: AsyncIterable<InferenceStreamEvent>,
  providerId: string,
): AsyncGenerator<InferenceStreamEvent> {
  let usage: Extract<InferenceStreamEvent, { type: "usage" }> | undefined;
  let started = false;
  for await (const event of stream) {
    if (!started) {
      if (event.type === "usage") {
        usage = event;
        continue;
      }
      if (event.type === "token" && !event.delta) continue;
      started = true;
      if (usage) yield usage;
    }
    yield event;
  }
  if (!started) throw new Error(`${providerId} returned no text or tool call`);
}

/** The same provider and model count as one backup even across purposes. */
function backupKey(session: InferenceSession): string {
  const candidate = candidateFromSession(session);
  const provider = canonicalProviderId(candidate.providerId) ?? candidate.providerId;
  const derived = inferenceSessionId(session.providerId, candidate.model, session.purpose);
  const custom = session.sessionId && session.sessionId !== derived ? session.sessionId : "";
  return JSON.stringify([provider, candidate.model, custom]);
}

export class FallbackSession implements InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  readonly sessionId: string;
  lastDecision: InferenceRouteDecision | null = null;
  lastAnsweredBy: string | null = null;
  lastAnsweredSession: InferenceResponder | null = null;
  lastAttempts: InferenceAttempt[] = [];
  private readonly chain: InferenceSession[];
  private readonly entries: ChainEntry[];
  private readonly firstEventTimeoutMs: number;
  private hostBinding?: HostBinding;
  private patientOverride = false;

  constructor(
    purpose: InferencePurpose,
    sessions: InferenceSession[],
    firstEventTimeoutMs = defaultFirstEventTimeoutMs(process.env, purpose),
    private readonly abortSignal?: AbortSignal,
  ) {
    this.patientOverride =
      firstEventTimeoutMs !== defaultFirstEventTimeoutMs(process.env, purpose) ||
      Number(process.env.INFERENCE_FIRST_EVENT_TIMEOUT_MS) > 0;
    if (sessions.length === 0) throw new Error("FallbackSession requires at least one provider");
    this.purpose = purpose;
    this.chain = sessions;
    const candidates = identifyCandidates(sessions.map(candidateFromSession), purpose);
    this.entries = sessions.map((session, index) => ({
      session,
      candidate: candidates[index] as IdentifiedDecisionCandidate,
    }));
    this.providerId = sessions.map((s) => s.providerId).join(">");
    this.sessionId = `${purpose}[${candidates.map((c) => c.sessionId).join(">")}]`;
    this.firstEventTimeoutMs = firstEventTimeoutMs;
  }

  /** This chain's first session, then the backup chain, with slow providers last. */
  withBackup(backup: FallbackSession | null, slow: readonly string[], ms: number): FallbackSession {
    const [head, ...rest] = this.chain;
    if (!head) return this;
    const seen = new Set([backupKey(head)]);
    const tail: InferenceSession[] = [];
    for (const session of [...(backup?.chain ?? []), ...rest]) {
      const key = backupKey(session);
      if (seen.has(key)) continue;
      seen.add(key);
      tail.push(session);
    }
    const late = new Set(slow);
    const isLate = (session: InferenceSession) =>
      late.has(session.providerId) || late.has(candidateFromSession(session).sessionId);
    return this.inheritHostBinding(
      new FallbackSession(
        this.purpose,
        [head, ...tail.filter((session) => !isLate(session)), ...tail.filter(isLate)],
        ms,
        this.abortSignal,
      ),
    );
  }

  /** Same chain with a different patience for a silent provider. */
  withFirstEventTimeout(ms: number): FallbackSession {
    return this.inheritHostBinding(
      new FallbackSession(this.purpose, this.chain, ms, this.abortSignal),
    );
  }

  /** Same chain bounded for PC decisions. This instance stays unbounded. */
  withHostDeadline(options: HostDecisionDeadlineOptions = {}): FallbackSession {
    const source = this.hostBinding?.source ?? this;
    const bound = new FallbackSession(
      this.purpose,
      this.chain,
      this.firstEventTimeoutMs,
      this.abortSignal,
    );
    bound.hostBinding = { options, report: null, source };
    bound.patientOverride = this.patientOverride;
    return bound;
  }

  /** Report of the latest bounded call made through this instance. */
  get lastHostDecision(): HostDecisionReport | null {
    return this.hostBinding?.report ?? null;
  }

  private inheritHostBinding(derived: FallbackSession): FallbackSession {
    derived.patientOverride = true;
    if (this.hostBinding) derived.hostBinding = this.hostBinding;
    return derived;
  }

  streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
    signal = this.abortSignal,
    deadline?: HostDecisionDeadlineOptions,
  ): AsyncIterable<InferenceStreamEvent> {
    const binding = this.hostBinding;
    const options = deadline ?? binding?.options;
    if (!options) {
      const outer = adoptHostDecision(signal);
      if (outer) {
        return this.streamBounded(outer, messages, tools, undefined);
      }
      return this.streamUnbounded(messages, tools, signal);
    }
    const caller =
      signal && this.abortSignal && signal !== this.abortSignal
        ? AbortSignal.any([signal, this.abortSignal])
        : signal;
    return runHostDecision(
      options,
      caller,
      (run) => this.streamBounded(run, messages, tools, binding?.source),
      (report) => {
        if (binding) binding.report = report;
      },
    );
  }

  private async *streamBounded(
    run: HostDecisionRun,
    messages: ModelMessage[],
    tools: InferenceTool[] | undefined,
    source: FallbackSession | undefined,
  ): AsyncGenerator<InferenceStreamEvent> {
    const decision = decideInferenceRoute(
      { purpose: this.purpose, messages, tools },
      this.entries.map((entry) => entry.candidate),
    );
    const attempts: InferenceAttempt[] = [];
    decision.attempts = attempts;
    run.attempts = attempts;
    // Route metadata is mirrored so callers still holding the original chain see it.
    const holders = source && source !== this ? [this, source] : [this];
    for (const holder of holders) {
      holder.lastDecision = decision;
      holder.lastAnsweredBy = null;
      holder.lastAnsweredSession = null;
      holder.lastAttempts = attempts;
    }
    emitInferenceDecision({ type: "route", purpose: this.purpose, decision });

    const bySession = new Map(this.entries.map((entry) => [entry.candidate.sessionId, entry]));
    const chain: ChainEntry[] = [];
    for (const id of decision.rankedSessionIds) {
      const entry = bySession.get(id);
      if (entry) chain.push(entry);
    }
    if (decision.status === "no_eligible_session" || chain.length === 0) {
      throw new NoEligibleInferenceSessionError(decision);
    }

    const wentSilent: IdentifiedDecisionCandidate[] = [];
    const attempted: string[] = [];
    const attemptedSessionIds: string[] = [];
    let lastError: unknown;
    for (let i = 0; i < chain.length; i++) {
      run.check();
      const entry = chain[i];
      if (!entry) continue;
      const { session, candidate } = entry;
      const { providerId, model, sessionId } = candidate;
      const identity = { sessionId, providerId, ...(model ? { model } : {}) };
      const next = chain[i + 1];
      attempted.push(providerId);
      attemptedSessionIds.push(sessionId);
      const startedAt = run.clock.now();
      const elapsed = () => Math.round(run.clock.now() - startedAt);
      const state: HostAttemptState = { committed: false };
      let answered: InferenceAttempt | undefined;
      let responder: InferenceResponder | undefined;
      try {
        yield* hostAttempt(run, session, identity, messages, tools, state, {
          // An explicit per-provider patience still applies; a built-in default
          // does not undercut an explicit host override.
          firstOutputMs:
            next && (this.patientOverride || !run.explicitFirstOutput)
              ? Math.min(run.firstOutputMs, this.firstEventTimeoutMs)
              : run.firstOutputMs,
          requireAnswer: messages.length > 0,
          onCommit: () => {
            const benchMs = defaultBenchMs();
            for (const silent of wentSilent) {
              benchProvider(silent.providerId, benchMs, silent.model);
            }
            const latencyMs = elapsed();
            responder = { ...identity, latencyMs };
            answered = { ...identity, outcome: "answered", latencyMs };
            attempts.push(answered);
            decision.responder = responder;
            for (const holder of holders) {
              if (holder.lastDecision !== decision) continue;
              holder.lastAnsweredBy = providerId;
              holder.lastAnsweredSession = responder;
            }
            emitInferenceDecision({
              type: "answered",
              providerId,
              attempted,
              fallback: attemptedSessionIds.length > 1,
              estimatedTokens: decision.estimatedTokens,
              decisionId: decision.decisionId,
              sessionId,
              ...(model ? { model } : {}),
              attemptedSessionIds,
              latencyMs,
            });
          },
        });
        if (responder) {
          if (run.usage) responder.usage = run.usage;
          recordProviderSuccess(providerId, model);
        }
        return;
      } catch (error) {
        if (run.signal?.aborted) throw error;
        run.usage = undefined;
        lastError = error;
        const latencyMs = elapsed();
        const switchIds = {
          decisionId: decision.decisionId,
          fromSessionId: sessionId,
          ...(next ? { toSessionId: next.candidate.sessionId } : {}),
          latencyMs,
        };
        if (error instanceof HostDecisionTimeoutError) {
          if (answered) {
            answered.outcome = "timeout";
            answered.errorKind = "timeout";
          } else {
            attempts.push({ ...identity, outcome: "timeout", latencyMs, errorKind: "timeout" });
          }
          if (state.committed || !next || error.reason === "total" || error.reason === "budget") {
            throw error;
          }
          run.check();
          wentSilent.push(candidate);
          emitInferenceDecision({
            type: "switch",
            from: providerId,
            to: next.candidate.providerId,
            ...switchIds,
            kind: "timeout",
            message: error.message,
          });
          continue;
        }
        const classified = recordProviderFailure(providerId, error, model);
        if (answered) {
          answered.outcome = "failed";
          answered.errorKind = classified.kind;
        } else {
          attempts.push({
            ...identity,
            outcome: classified.kind === "timeout" ? "timeout" : "failed",
            latencyMs,
            errorKind: classified.kind,
          });
        }
        if (state.committed || !next || !classified.retryable) throw error;
        const cooldownUntil = providerCooldownUntil(providerId, model);
        emitInferenceDecision({
          type: "switch",
          from: providerId,
          to: next.candidate.providerId,
          ...switchIds,
          kind: classified.kind,
          ...(classified.status !== undefined ? { status: classified.status } : {}),
          message: classified.message,
          ...(classified.learnedLimit !== undefined
            ? { learnedLimit: classified.learnedLimit }
            : {}),
          ...(cooldownUntil > inferenceDecisionNow()
            ? { cooldownMs: cooldownUntil - inferenceDecisionNow() }
            : {}),
        });
      }
    }
    throw lastError;
  }

  private async *streamUnbounded(
    messages: ModelMessage[],
    tools?: InferenceTool[],
    signal = this.abortSignal,
  ): AsyncIterable<InferenceStreamEvent> {
    signal?.throwIfAborted();
    let lastError: unknown;
    const decision = decideInferenceRoute(
      { purpose: this.purpose, messages, tools },
      this.entries.map((entry) => entry.candidate),
    );
    const attempts: InferenceAttempt[] = [];
    decision.attempts = attempts;
    this.lastDecision = decision;
    this.lastAnsweredBy = null;
    this.lastAnsweredSession = null;
    this.lastAttempts = attempts;
    emitInferenceDecision({ type: "route", purpose: this.purpose, decision });

    const bySession = new Map(this.entries.map((entry) => [entry.candidate.sessionId, entry]));
    const chain: ChainEntry[] = [];
    for (const id of decision.rankedSessionIds) {
      const entry = bySession.get(id);
      if (entry) chain.push(entry);
    }
    if (decision.status === "no_eligible_session" || chain.length === 0) {
      throw new NoEligibleInferenceSessionError(decision);
    }

    // Benched only once a later provider proves it can answer, so a slow but working
    // provider is not demoted when everything behind it is worse.
    const wentSilent: IdentifiedDecisionCandidate[] = [];
    const attempted: string[] = [];
    const attemptedSessionIds: string[] = [];
    for (let i = 0; i < chain.length; i++) {
      signal?.throwIfAborted();
      const entry = chain[i];
      if (!entry) continue;
      const { session, candidate } = entry;
      const { providerId, model, sessionId } = candidate;
      const identity = { sessionId, providerId, ...(model ? { model } : {}) };
      const next = chain[i + 1];
      const hasNext = next !== undefined;
      attempted.push(providerId);
      attemptedSessionIds.push(sessionId);
      const startedAt = performance.now();
      const elapsed = () => Math.round(performance.now() - startedAt);
      const answered = (): InferenceResponder => {
        const latencyMs = elapsed();
        const responder: InferenceResponder = { ...identity, latencyMs };
        attempts.push({ ...identity, outcome: "answered", latencyMs });
        // A late reply must not overwrite another request's route metadata.
        if (this.lastDecision === decision) {
          this.lastAnsweredBy = providerId;
          this.lastAnsweredSession = responder;
        }
        decision.responder = responder;
        return responder;
      };
      // A failure before the first event can fall through. Once any event has
      // been yielded, the caller already observed this provider, so a later
      // error must not be stitched onto another provider's stream.
      let yielded = false;
      const attempt = new AbortController();
      const requestSignal = signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal;
      let iter: AsyncIterator<InferenceStreamEvent> | undefined;
      try {
        const stream = session.streamComplete(messages, tools, requestSignal);
        iter = (messages.length ? requireAnswer(stream, providerId) : stream)[
          Symbol.asyncIterator
        ]();
        // A provider that accepts the request and then says nothing never errors, so
        // without a deadline the chain would wait on it forever. The last one has no
        // fallback and keeps the caller's own stop and time limits.
        const timer = hasNext
          ? setTimeout(() => {
              const seconds = Math.round(this.firstEventTimeoutMs / 1000);
              attempt.abort(
                new SilentProviderError(`${providerId} sent nothing for ${seconds}s (timeout)`),
              );
            }, this.firstEventTimeoutMs)
          : undefined;
        const first = await nextWithSignal(iter, requestSignal).finally(() => clearTimeout(timer));
        signal?.throwIfAborted();
        if (first.done) return;
        const benchMs = defaultBenchMs();
        for (const silent of wentSilent) benchProvider(silent.providerId, benchMs, silent.model);
        const responder = answered();
        emitInferenceDecision({
          type: "answered",
          providerId,
          attempted,
          fallback: attemptedSessionIds.length > 1,
          estimatedTokens: decision.estimatedTokens,
          decisionId: decision.decisionId,
          sessionId,
          ...(model ? { model } : {}),
          attemptedSessionIds,
          latencyMs: responder.latencyMs,
        });
        let current: IteratorResult<InferenceStreamEvent> = first;
        try {
          while (!current.done) {
            signal?.throwIfAborted();
            if (current.value.type === "usage") responder.usage = current.value.usage;
            yielded = true;
            yield current.value;
            current = signal ? await nextWithSignal(iter, signal) : await iter.next();
          }
          signal?.throwIfAborted();
          recordProviderSuccess(providerId, model);
          return;
        } finally {
          if (!current.done && !requestSignal.aborted) await iter.return?.();
        }
      } catch (error) {
        // SDKs can translate cancellation into transport errors or empty output.
        // Caller cancellation must never trigger failover or a provider cooldown.
        signal?.throwIfAborted();
        const err = attempt.signal.aborted ? attempt.signal.reason : error;
        lastError = err;
        const latencyMs = elapsed();
        const switchIds = {
          decisionId: decision.decisionId,
          fromSessionId: sessionId,
          ...(next ? { toSessionId: next.candidate.sessionId } : {}),
          latencyMs,
        };
        if (err instanceof SilentProviderError) {
          wentSilent.push(candidate);
          attempts.push({ ...identity, outcome: "timeout", latencyMs, errorKind: "timeout" });
        } else {
          const classified = recordProviderFailure(providerId, err, model);
          const partial = yielded ? attempts.at(-1) : undefined;
          if (partial) {
            partial.outcome = "failed";
            partial.errorKind = classified.kind;
          } else {
            attempts.push({
              ...identity,
              outcome: classified.kind === "timeout" ? "timeout" : "failed",
              latencyMs,
              errorKind: classified.kind,
            });
          }
          if (yielded || !hasNext || !classified.retryable) throw err;
          const cooldownUntil = providerCooldownUntil(providerId, model);
          emitInferenceDecision({
            type: "switch",
            from: providerId,
            to: next?.candidate.providerId,
            ...switchIds,
            kind: classified.kind,
            ...(classified.status !== undefined ? { status: classified.status } : {}),
            message: classified.message,
            ...(classified.learnedLimit !== undefined
              ? { learnedLimit: classified.learnedLimit }
              : {}),
            ...(cooldownUntil > inferenceDecisionNow()
              ? { cooldownMs: cooldownUntil - inferenceDecisionNow() }
              : {}),
          });
          continue;
        }
        if (yielded || !hasNext) throw err;
        emitInferenceDecision({
          type: "switch",
          from: providerId,
          to: next?.candidate.providerId,
          ...switchIds,
          kind: "timeout",
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        // An iterator ignoring abort may still have a pending next(). Do not
        // wait for its queued return() before switching providers or stopping.
        if (requestSignal.aborted) void Promise.resolve(iter?.return?.()).catch(() => {});
      }
    }
    throw lastError;
  }
}

/**
 * Bound every later call on any session for PC decisions. A FallbackSession
 * comes back as a FallbackSession, so `instanceof` checks keep working.
 */
export function withHostDecisionDeadline(
  session: FallbackSession,
  options?: HostDecisionDeadlineOptions,
): FallbackSession & HostDecisionSession;
export function withHostDecisionDeadline(
  session: InferenceSession,
  options?: HostDecisionDeadlineOptions,
): HostDecisionSession;
export function withHostDecisionDeadline(
  session: InferenceSession,
  options: HostDecisionDeadlineOptions = {},
): HostDecisionSession {
  if (session instanceof FallbackSession) return session.withHostDeadline(options);
  return new BoundedSession(
    session instanceof BoundedSession ? session.unwrap() : session,
    options,
  );
}

async function nextWithSignal(
  iter: AsyncIterator<InferenceStreamEvent>,
  signal: AbortSignal,
): Promise<IteratorResult<InferenceStreamEvent>> {
  signal.throwIfAborted();
  let onAbort = () => {};
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([iter.next(), cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function createFallbackSession(
  purpose: InferencePurpose,
  providers: ProviderFactory[],
  models?: Partial<Record<string, string>>,
  options?: InferenceSessionOptions,
  skipMissingKeys = true,
): InferenceSession {
  const sessions: InferenceSession[] = [];
  const skipped: string[] = [];
  for (const provider of providers) {
    try {
      const model =
        models?.[provider.id] ?? models?.[canonicalProviderId(provider.id) ?? provider.id];
      sessions.push(provider.createSession(purpose, model, options));
    } catch (err) {
      if (skipMissingKeys && err instanceof MissingApiKeyError) {
        skipped.push(err.message);
        continue;
      }
      throw err;
    }
  }
  if (sessions.length === 0) {
    throw new Error(
      skipped.length
        ? `No inference provider is ready. ${skipped.join(" ")}`
        : "FallbackSession requires at least one provider",
    );
  }
  return new FallbackSession(purpose, sessions, undefined, options?.abortSignal);
}

/** Build a fallback chain for one task role, with that role's provider order and models. */
export function createRoleFallbackSession(
  role: InferenceRole,
  providers: ProviderFactory[],
  options?: InferenceSessionOptions,
  skipMissingKeys = true,
  routeOptions?: RoleRouteOptions,
): InferenceSession {
  const route = resolveRoleRoute(role, process.env, routeOptions, providers);
  return createFallbackSession(
    route.purpose,
    providersForRole(providers, route),
    route.models,
    options,
    skipMissingKeys,
  );
}
