/** One streaming path for OpenAI-compatible providers, including local servers. */

import type { ModelMessage } from "@agentos/shared";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { stepCountIs, streamText } from "ai";
import { toCoreMessages, toToolSet } from "../convert.ts";
import { type ProviderSpec, prepareProviderMessages } from "../provider-spec.ts";
import type { InferenceSessionOptions, InferenceStreamEvent, InferenceTool } from "../session.ts";
import { mapFullStream } from "../stream.ts";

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
    yield* streamAnthropic(spec, prepared, tools);
    return;
  }
  const client = createOpenAI({
    apiKey: spec.apiKey,
    ...(spec.baseURL ? { baseURL: spec.baseURL } : {}),
    ...(spec.headers ? { headers: spec.headers } : {}),
    name: spec.id,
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
): AsyncIterable<InferenceStreamEvent> {
  const client = createAnthropic({
    apiKey: spec.apiKey,
    ...(spec.baseURL ? { baseURL: spec.baseURL } : {}),
  });
  const coreMessages = toCoreMessages(messages);
  const systemMessage = coreMessages.find((message) => message.role === "system");
  if (
    systemMessage &&
    typeof systemMessage.content === "string" &&
    systemMessage.content.length >= 1024
  ) {
    systemMessage.providerOptions = { anthropic: { cacheControl: { type: "ephemeral" } } };
  }
  const result = streamText({
    model: client(spec.model),
    allowSystemInMessages: true,
    messages: coreMessages,
    tools: toToolSet(tools),
    stopWhen: stepCountIs(1),
  });
  yield* mapFullStream(result, spec.id);
}
