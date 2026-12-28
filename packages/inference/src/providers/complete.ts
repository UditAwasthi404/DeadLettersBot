/** One streaming path for OpenAI-compatible providers, including local servers. */

import type { ModelMessage } from "@agentos/shared";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { stepCountIs, streamText } from "ai";
import { applyAnthropicCacheBreakpoints, toCoreMessages, toToolSet } from "../convert.ts";
import { type ProviderSpec, prepareProviderMessages } from "../provider-spec.ts";
import type { InferenceSessionOptions, InferenceStreamEvent, InferenceTool } from "../session.ts";
import { mapFullStream } from "../stream.ts";
import { createGeminiSignatureFetch } from "./gemini-signatures.ts";

export async function* streamProvider(
  spec: ProviderSpec,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
  options?: InferenceSessionOptions,
): AsyncIterable<InferenceStreamEvent> {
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
    yield* streamAnthropic(spec, prepared, tools, options);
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
  });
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
    ...(Object.keys(openaiOptions).length > 0
      ? { providerOptions: { openai: openaiOptions } }
      : {}),
    stopWhen: stepCountIs(1),
  });
  yield* mapFullStream(result, spec.id);
}

async function* streamAnthropic(
  spec: ProviderSpec,
  messages: ModelMessage[],
  tools: InferenceTool[] | undefined,
  options?: InferenceSessionOptions,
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
      stopWhen: stepCountIs(1),
    });
  };

  let yieldedAny = false;
  try {
    for await (const event of mapFullStream(runOnce(requestedTtl), spec.id)) {
      if (event.type === "token" || event.type === "toolCall") yieldedAny = true;
      yield event;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!yieldedAny && requestedTtl === "1h" && /ttl|extended-cache-ttl|cache_control/i.test(msg)) {
      yield* mapFullStream(runOnce("5m"), spec.id);
      return;
    }
    throw err;
  }
}
