/**
 * Provider fallback: primary → secondary → tertiary on rate limit / error
 * (ARCHITECTURE.md §6).
 */
import type { ModelMessage } from "@agentos/shared";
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

export function isRetryableInferenceError(err: unknown): boolean {
  if (!err || typeof err !== "object") return true;
  const e = err as { statusCode?: number; status?: number; message?: string };
  const status = e.statusCode ?? e.status;
  if (status === 402 || status === 429 || status === 500 || status === 502 || status === 503)
    return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("timeout") ||
    msg.includes("overloaded") ||
    msg.includes("econnreset")
  );
}

/** How long a provider may stay silent before the next one in the chain is tried. */
export function defaultFirstEventTimeoutMs(env: Record<string, string | undefined> = process.env) {
  const configured = Number(env.INFERENCE_FIRST_EVENT_TIMEOUT_MS);
  return Number.isFinite(configured) && configured > 0 ? configured : 60_000;
}

function defaultBenchMs(env: Record<string, string | undefined> = process.env) {
  const configured = Number(env.INFERENCE_SILENT_BENCH_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : 5 * 60_000;
}

class SilentProviderError extends Error {}

/** Providers that recently went silent, shared across sessions: providerId → benched until. */
const benchedUntil = new Map<string, number>();

export function resetBenchedProviders() {
  benchedUntil.clear();
}

export class FallbackSession implements InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  private readonly chain: InferenceSession[];
  private readonly firstEventTimeoutMs: number;

  constructor(
    purpose: InferencePurpose,
    sessions: InferenceSession[],
    firstEventTimeoutMs = defaultFirstEventTimeoutMs(),
  ) {
    if (sessions.length === 0) throw new Error("FallbackSession requires at least one provider");
    this.purpose = purpose;
    this.chain = sessions;
    this.providerId = sessions.map((s) => s.providerId).join(">");
    this.firstEventTimeoutMs = firstEventTimeoutMs;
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
    const now = Date.now();
    const isBenched = (s: InferenceSession) => (benchedUntil.get(s.providerId) ?? 0) > now;
    const chain = [
      ...this.chain.filter((s) => !isBenched(s)),
      ...this.chain.filter((s) => isBenched(s)),
    ];
    // Benched only once a later provider proves it can answer, so a slow but working
    // provider is not demoted when everything behind it is worse.
    const wentSilent: string[] = [];
    for (let i = 0; i < chain.length; i++) {
      const session = chain[i];
      if (!session) continue;
      const hasNext = i < chain.length - 1;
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
        if (first.done) return;
        benchedUntil.delete(session.providerId);
        const benchMs = defaultBenchMs();
        for (const id of wentSilent) benchedUntil.set(id, Date.now() + benchMs);
        yield first.value;
        yielded = true;
        while (true) {
          const next = await iter.next();
          if (next.done) return;
          yield next.value;
        }
      } catch (err) {
        lastError = err;
        if (err instanceof SilentProviderError) wentSilent.push(session.providerId);
        if (yielded || !hasNext || !isRetryableInferenceError(err)) throw err;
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
