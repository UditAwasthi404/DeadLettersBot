/** REQ-I01/I02: provider-agnostic InferenceSession (BUILD_PLAN Track B). */

import { type ModelMessage, type TokenUsage, type ToolCall, observeMillis } from "@agentos/shared";
import type { ZodTypeAny } from "zod";

export type InferencePurpose = "main" | "executor" | "summarization";

export interface InferenceSessionOptions {
  /** Stable per-agent key used by providers for cache-aware routing. */
  promptCacheKey?: string;
  /** Overrides the provider HTTP base URL for this session. */
  baseURL?: string;
  /** Static prefix cache TTL hint for providers supporting extended ephemeral caching (e.g. Anthropic). */
  cacheTtl?: "5m" | "1h";
  /** Cancels the in-flight provider request. */
  abortSignal?: AbortSignal;
}

export interface InferenceTool {
  name: string;
  description: string;
  parameters: ZodTypeAny;
}

export type InferenceStreamEvent =
  | { type: "token"; delta: string }
  | { type: "reasoning"; delta: string }
  | { type: "toolCall"; toolCall: ToolCall }
  | { type: "usage"; usage: TokenUsage };

export interface InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  /** Exact model this session calls, when known. */
  readonly model?: string;
  /** Stable identity from inferenceSessionId; derived when omitted. */
  readonly sessionId?: string;
  streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
    signal?: AbortSignal,
  ): AsyncIterable<InferenceStreamEvent>;
}

/** Stable identity for one provider, model, and purpose. */
export function inferenceSessionId(providerId: string, model?: string, purpose?: string): string {
  const base = model ? `${providerId}:${model}` : providerId;
  return purpose ? `${base}@${purpose}` : base;
}

export async function* observeInferenceStream(
  session: InferenceSession,
  messages: ModelMessage[],
  tools?: InferenceTool[],
  signal?: AbortSignal,
): AsyncIterable<InferenceStreamEvent> {
  const startedAt = performance.now();
  try {
    yield* session.streamComplete(messages, tools, signal);
  } finally {
    observeMillis("inference_duration_ms", performance.now() - startedAt, {
      provider: session.providerId,
    });
  }
}

export interface ProviderFactory {
  readonly id: string;
  createSession(
    purpose: InferencePurpose,
    model?: string,
    options?: InferenceSessionOptions,
  ): InferenceSession;
}
