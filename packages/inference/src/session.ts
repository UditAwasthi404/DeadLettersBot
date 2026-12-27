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
}

export interface InferenceTool {
  name: string;
  description: string;
  parameters: ZodTypeAny;
}

export type InferenceStreamEvent =
  | { type: "token"; delta: string }
  | { type: "toolCall"; toolCall: ToolCall }
  | { type: "usage"; usage: TokenUsage };

export interface InferenceSession {
  readonly purpose: InferencePurpose;
  readonly providerId: string;
  streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
  ): AsyncIterable<InferenceStreamEvent>;
}

export async function* observeInferenceStream(
  session: InferenceSession,
  messages: ModelMessage[],
  tools?: InferenceTool[],
): AsyncIterable<InferenceStreamEvent> {
  const startedAt = performance.now();
  try {
    yield* session.streamComplete(messages, tools);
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
