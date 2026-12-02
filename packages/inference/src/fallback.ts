/**
 * Provider fallback: primary → secondary → tertiary on rate limit / error
 * (ARCHITECTURE.md §6).
 */
import type { ModelMessage } from "@agentos/shared";
import { MissingApiKeyError } from "./provider-spec.ts";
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
  if (status === 429 || status === 500 || status === 502 || status === 503) return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("timeout") ||
    msg.includes("overloaded") ||
    msg.includes("econnreset")
  );
}

export class FallbackSession implements InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  private readonly chain: InferenceSession[];

  constructor(purpose: InferencePurpose, sessions: InferenceSession[]) {
    if (sessions.length === 0) throw new Error("FallbackSession requires at least one provider");
    this.purpose = purpose;
    this.chain = sessions;
    this.providerId = sessions.map((s) => s.providerId).join(">");
  }

  async *streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
  ): AsyncIterable<InferenceStreamEvent> {
    let lastError: unknown;
    for (let i = 0; i < this.chain.length; i++) {
      const session = this.chain[i];
      if (!session) continue;
      // A failure before the first event can fall through. Once any event has
      // been yielded, the caller already observed this provider, so a later
      // error must not be stitched onto another provider's stream.
      let yielded = false;
      try {
        const iter = session.streamComplete(messages, tools)[Symbol.asyncIterator]();
        const first = await iter.next();
        if (first.done) return;
        yield first.value;
        yielded = true;
        while (true) {
          const next = await iter.next();
          if (next.done) return;
          yield next.value;
        }
      } catch (err) {
        lastError = err;
        const hasNext = i < this.chain.length - 1;
        if (yielded || !hasNext || !isRetryableInferenceError(err)) throw err;
      }
    }
    throw lastError;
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
