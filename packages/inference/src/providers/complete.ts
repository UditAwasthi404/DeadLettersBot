/** One streaming path for OpenAI-compatible providers, including local servers. */

import type { ModelMessage } from "@agentos/shared";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { stepCountIs, streamText } from "ai";
import { applyAnthropicCacheBreakpoints, toCoreMessages, toToolSet } from "../convert.ts";
import { type ProviderSpec, prepareProviderMessages } from "../provider-spec.ts";
import type { InferenceSessionOptions, InferenceStreamEvent, InferenceTool } from "../session.ts";
import { type StreamWatch, currentStreamWatch, mapFullStream } from "../stream.ts";
import { createColabFastFetch } from "./colab-fast-wire.ts";
import { createGeminiSignatureFetch } from "./gemini-signatures.ts";

export async function* streamProvider(
  spec: ProviderSpec,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
  configured?: InferenceSessionOptions,
): AsyncIterable<InferenceStreamEvent> {
  // Host-bounded requests must be cancellable even through sessions that drop the signal.
  const watch = currentStreamWatch();
  const options =
    watch && configured?.abortSignal !== watch.signal
      ? {
          ...configured,
          abortSignal: configured?.abortSignal
            ? AbortSignal.any([configured.abortSignal, watch.signal])
            : watch.signal,
        }
      : configured;
  if (messages.length === 0) {
    yield {
      type: "usage",
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, source: "estimate" },
    };
    return;
  }
  if (tools?.length && !spec.capabilities.tools) {
    throw new Error(
      `Provider "${spec.id}" has tool calling disabled (INFERENCE_TOOLS=0). AgentOS needs tools to act on the computer. Unset INFERENCE_TOOLS or pick a tool-capable model.`,
    );
  }
  const prepared = prepareProviderMessages(messages, spec.capabilities.vision);
  if (spec.wire === "anthropic") {
    yield* streamAnthropic(spec, prepared, tools, options, watch);
    return;
  }
  const client = createOpenAI({
    apiKey: spec.apiKey,
    ...(spec.baseURL ? { baseURL: spec.baseURL } : {}),
    ...(spec.headers ? { headers: spec.headers } : {}),
    name: spec.id,
    ...(spec.id === "google" && (!spec.baseURL || spec.baseURL.includes("googleapis.com"))
      ? { fetch: createGeminiSignatureFetch(spec.model) }
      : {}),
    ...(spec.id === "colab-fast" ? { fetch: createColabFastFetch(spec.reasoningEffort) } : {}),
  });
  const thinkingOff =
    spec.id === "colab-fast" && (!spec.reasoningEffort || spec.reasoningEffort === "none");
  const colabSampling =
    spec.id === "colab-fast"
      ? thinkingOff
        ? { temperature: 0.7, topP: 0.8, presencePenalty: 1.5 }
        : { temperature: 1.0, topP: 0.95, presencePenalty: 0 }
      : {};
  // xAI, Gemini, OpenRouter, Ollama, and other compatible servers speak Chat Completions.
  // OpenAI's own default in this SDK is the Responses API.
  const model = spec.wire === "responses" ? client(spec.model) : client.chat(spec.model);
  const openaiOptions: Record<string, string> = {};
  if (options?.promptCacheKey && (spec.id === "openai" || spec.id === "xai")) {
    openaiOptions.promptCacheKey = options.promptCacheKey;
  }
  if (spec.reasoningEffort) {
    openaiOptions.reasoningEffort = spec.reasoningEffort;
  }
  const result = streamText({
    model,
    allowSystemInMessages: true,
    messages: toCoreMessages(prepared, { wire: spec.wire }),
    tools: spec.capabilities.tools ? toToolSet(tools) : undefined,
    ...(spec.maxTokens !== undefined ? { maxOutputTokens: spec.maxTokens } : {}),
    ...(spec.seed !== undefined ? { seed: spec.seed } : {}),
    ...colabSampling,
    ...(options?.abortSignal ? { abortSignal: options.abortSignal } : {}),
    ...(Object.keys(openaiOptions).length > 0 || spec.id === "colab-fast"
      ? {
          providerOptions: {
            openai: {
              ...openaiOptions,
              ...(spec.id === "colab-fast" ? { parallelToolCalls: true } : {}),
            },
          },
        }
      : {}),
    stopWhen: stepCountIs(1),
    // Chat Completions drops `reasoning_content`. Raw chunks keep it so Qwen4
    // thinking can be stored and sent back on the next turn.
    // A down Colab tunnel should fall back immediately instead of sitting in SDK retries.
    ...(spec.id === "colab-fast" ? { includeRawChunks: true, maxRetries: 0 } : {}),
  });
  yield* mapFullStream(result, spec.id, watch);
}

async function* streamAnthropic(
  spec: ProviderSpec,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
  options?: InferenceSessionOptions,
  watch?: StreamWatch,
): AsyncIterable<InferenceStreamEvent> {
  const requestedTtl: "5m" | "1h" =
    options?.cacheTtl ??
    (spec.purpose === "executor" || spec.purpose === "summarization" ? "5m" : "1h");

  const runOnce = (ttl: "5m" | "1h") => {
    const headers: Record<string, string> = {
      ...(spec.headers ?? {}),
      ...(ttl === "1h" ? { "anthropic-beta": "extended-cache-ttl-2025-04-11" } : {}),
    };
    const client = createAnthropic({
      apiKey: spec.apiKey,
      ...(spec.baseURL ? { baseURL: spec.baseURL } : {}),
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    });
    const coreMessages = applyAnthropicCacheBreakpoints(toCoreMessages(messages), ttl);
    return streamText({
      model: client(spec.model),
      allowSystemInMessages: true,
      messages: coreMessages,
      tools: spec.capabilities.tools ? toToolSet(tools, { anthropicCacheTtl: ttl }) : undefined,
      ...(spec.maxTokens !== undefined ? { maxOutputTokens: spec.maxTokens } : {}),
      ...(options?.abortSignal ? { abortSignal: options.abortSignal } : {}),
      stopWhen: stepCountIs(1),
    });
  };

  let yieldedAny = false;
  try {
    for await (const event of mapFullStream(runOnce(requestedTtl), spec.id, watch)) {
      if (event.type === "token" || event.type === "toolCall") yieldedAny = true;
      yield event;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!yieldedAny && requestedTtl === "1h" && /ttl|extended-cache-ttl|cache_control/i.test(msg)) {
      if (watch) watch.openToolInputs = 0;
      yield* mapFullStream(runOnce("5m"), spec.id, watch);
      return;
    }
    throw err;
  }
}
