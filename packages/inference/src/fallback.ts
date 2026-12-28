/**
 * Provider fallback: primary → secondary → tertiary on rate limit / error
 * (ARCHITECTURE.md §6). Each streamComplete call re-ranks the chain with the
 * pre-flight Decision API before any network request.
 */
import type { ModelMessage } from "@agentos/shared";
import {
  benchProvider,
  candidateFromSession,
  clearProviderCooldown,
  decideInferenceRoute,
  emitInferenceDecision,
  inferenceDecisionNow,
  isRetryableInferenceError,
  providerCooldownUntil,
  recordProviderFailure,
  recordProviderSuccess,
  resetDecisionState,
} from "./decision-router.ts";
import { MissingApiKeyError } from "./provider-spec.ts";
import {
  type InferenceRole,
  type RoleRouteOptions,
  providersForRole,
  resolveRoleRoute,
} from "./role-router.ts";
import type {
  InferencePurpose,
  InferenceSession,
  InferenceSessionOptions,
  InferenceStreamEvent,
  InferenceTool,
  ProviderFactory,
} from "./session.ts";

export { classifyInferenceError, isRetryableInferenceError } from "./decision-router.ts";
export type { ClassifiedInferenceError, InferenceErrorKind } from "./decision-router.ts";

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

export class FallbackSession implements InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  lastDecision: ReturnType<typeof decideInferenceRoute> | null = null;
  lastAnsweredBy: string | null = null;
  private readonly chain: InferenceSession[];
  private readonly firstEventTimeoutMs: number;

  constructor(
    purpose: InferencePurpose,
    sessions: InferenceSession[],
    firstEventTimeoutMs = defaultFirstEventTimeoutMs(process.env, purpose),
  ) {
    if (sessions.length === 0) throw new Error("FallbackSession requires at least one provider");
    this.purpose = purpose;
    this.chain = sessions;
    this.providerId = sessions.map((s) => s.providerId).join(">");
    this.firstEventTimeoutMs = firstEventTimeoutMs;
  }

  /** This chain's first provider, then the backup chain, with slow providers last. */
  withBackup(backup: FallbackSession | null, slow: readonly string[], ms: number): FallbackSession {
    const [head, ...rest] = this.chain;
    if (!head) return this;
    const seen = new Set([head.providerId]);
    const tail: InferenceSession[] = [];
    for (const session of [...(backup?.chain ?? []), ...rest]) {
      if (seen.has(session.providerId)) continue;
      seen.add(session.providerId);
      tail.push(session);
    }
    const late = new Set(slow);
    return new FallbackSession(
      this.purpose,
      [
        head,
        ...tail.filter((session) => !late.has(session.providerId)),
        ...tail.filter((session) => late.has(session.providerId)),
      ],
      ms,
    );
  }

  /** Same chain with a different patience for a silent provider. */
  withFirstEventTimeout(ms: number): FallbackSession {
    return new FallbackSession(this.purpose, this.chain, ms);
  }

  async *streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
  ): AsyncIterable<InferenceStreamEvent> {
    let lastError: unknown;
    const decision = decideInferenceRoute(
      { purpose: this.purpose, messages, tools },
      this.chain.map((session) => candidateFromSession(session)),
    );
    this.lastDecision = decision;
    this.lastAnsweredBy = null;
    emitInferenceDecision({ type: "route", purpose: this.purpose, decision });

    const byId = new Map<string, InferenceSession[]>();
    for (const session of this.chain) {
      const list = byId.get(session.providerId) ?? [];
      list.push(session);
      byId.set(session.providerId, list);
    }
    const chain: InferenceSession[] = [];
    const used = new Set<InferenceSession>();
    for (const id of decision.rankedProviderIds) {
      const next = (byId.get(id) ?? []).find((session) => !used.has(session));
      if (!next) continue;
      chain.push(next);
      used.add(next);
    }
    for (const session of this.chain) {
      if (!used.has(session) && decision.restoredBecauseFiltered) {
        chain.push(session);
        used.add(session);
      }
    }
    if (chain.length === 0) chain.push(...this.chain);

    // Benched only once a later provider proves it can answer, so a slow but working
    // provider is not demoted when everything behind it is worse.
    const wentSilent: string[] = [];
    const attempted: string[] = [];
    for (let i = 0; i < chain.length; i++) {
      const session = chain[i];
      if (!session) continue;
      const hasNext = i < chain.length - 1;
      attempted.push(session.providerId);
      // A failure before the first event can fall through. Once any event has
      // been yielded, the caller already observed this provider, so a later
      // error must not be stitched onto another provider's stream.
      let yielded = false;
      try {
        const iter = session.streamComplete(messages, tools)[Symbol.asyncIterator]();
        // A provider that accepts the request and then says nothing never errors, so
        // without a deadline the chain would wait on it forever. The last one has no
        // fallback and keeps the caller's own stop and time limits.
        const first = hasNext
          ? await firstWithin(iter, this.firstEventTimeoutMs, session.providerId)
          : await iter.next();
        if (first.done) {
          this.lastAnsweredBy = session.providerId;
          recordProviderSuccess(session.providerId);
          return;
        }
        clearProviderCooldown(session.providerId);
        recordProviderSuccess(session.providerId);
        const benchMs = defaultBenchMs();
        for (const id of wentSilent) benchProvider(id, benchMs);
        this.lastAnsweredBy = session.providerId;
        emitInferenceDecision({
          type: "answered",
          providerId: session.providerId,
          attempted,
          fallback: attempted[0] !== session.providerId || attempted.length > 1,
          estimatedTokens: decision.estimatedTokens,
        });
        yield first.value;
        yielded = true;
        while (true) {
          const next = await iter.next();
          if (next.done) return;
          yield next.value;
        }
      } catch (err) {
        lastError = err;
        if (err instanceof SilentProviderError) {
          wentSilent.push(session.providerId);
        } else {
          const classified = recordProviderFailure(
            session.providerId,
            err,
            candidateFromSession(session).model,
          );
          if (yielded || !hasNext || !isRetryableInferenceError(err)) throw err;
          const cooldownUntil = providerCooldownUntil(session.providerId);
          emitInferenceDecision({
            type: "switch",
            from: session.providerId,
            to: chain[i + 1]?.providerId,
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
        if (yielded || !hasNext || !isRetryableInferenceError(err)) throw err;
        emitInferenceDecision({
          type: "switch",
          from: session.providerId,
          to: chain[i + 1]?.providerId,
          kind: "timeout",
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
    throw lastError;
  }
}

async function firstWithin(
  iter: AsyncIterator<InferenceStreamEvent>,
  ms: number,
  providerId: string,
): Promise<IteratorResult<InferenceStreamEvent>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void Promise.resolve(iter.return?.()).catch(() => {});
      reject(
        new SilentProviderError(
          `${providerId} sent nothing for ${Math.round(ms / 1000)}s (timeout)`,
        ),
      );
    }, ms);
  });
  try {
    return await Promise.race([iter.next(), silent]);
  } finally {
    clearTimeout(timer);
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
      sessions.push(provider.createSession(purpose, models?.[provider.id], options));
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
  return new FallbackSession(purpose, sessions);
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
