import { AsyncLocalStorage } from "node:async_hooks";
import { incrementCounter } from "@agentos/shared";
import type { OutputInterface, StreamTextResult, ToolSet } from "ai";
import type { InferenceStreamEvent } from "./session.ts";

/** Side channel for host-bounded requests. Absent for every other request. */
export interface StreamWatch {
  signal: AbortSignal;
  /** Tool arguments are arriving but the call is not complete yet. */
  toolProgress(): void;
  /** Tool inputs that started and have not produced a complete call. */
  openToolInputs: number;
}

const streamWatches = new AsyncLocalStorage<StreamWatch>();

export function currentStreamWatch(): StreamWatch | undefined {
  return streamWatches.getStore();
}

export function withStreamWatch<T>(watch: StreamWatch, run: () => T): T {
  return streamWatches.run(watch, run);
}

/** SGLang returns Qwen4 thinking in `reasoning_content`, which the chat parser drops. */
function reasoningFromRawChunk(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const choices = (raw as { choices?: Array<{ delta?: { reasoning_content?: unknown } }> }).choices;
  const reasoning = choices?.[0]?.delta?.reasoning_content;
  return typeof reasoning === "string" ? reasoning : "";
}

/** Map Vercel AI SDK fullStream parts → token | toolCall events. */
export async function* mapFullStream(
  result: StreamTextResult<
    ToolSet,
    Record<string, unknown>,
    OutputInterface<string, string, never>
  >,
  providerId: string,
  watch?: StreamWatch,
): AsyncIterable<InferenceStreamEvent> {
  for await (const part of result.fullStream) {
    if (watch) {
      if (part.type === "tool-input-start") watch.openToolInputs += 1;
      else if (part.type === "tool-input-delta" && part.delta) watch.toolProgress();
      else if (part.type === "tool-call" && watch.openToolInputs > 0) watch.openToolInputs -= 1;
    }
    if (part.type === "error") {
      const error = part.error;
      throw error instanceof Error
        ? error
        : new Error(typeof error === "string" ? error : "inference request failed");
    }
    if (part.type === "text-delta") {
      yield { type: "token", delta: part.text };
    } else if (part.type === "reasoning-delta") {
      yield { type: "reasoning", delta: part.text };
    } else if (part.type === "raw") {
      const reasoning = reasoningFromRawChunk(part.rawValue);
      if (reasoning) yield { type: "reasoning", delta: reasoning };
    } else if (part.type === "tool-call") {
      yield {
        type: "toolCall",
        toolCall: {
          id: part.toolCallId,
          name: part.toolName,
          args: part.input as Record<string, unknown>,
        },
      };
    }
  }
  try {
    const usage = await result.usage;
    const promptTokens = usage.inputTokens ?? 0;
    const completionTokens = usage.outputTokens ?? 0;
    const cachedPromptTokens = usage.inputTokenDetails.cacheReadTokens ?? 0;
    const cacheWritePromptTokens = usage.inputTokenDetails.cacheWriteTokens ?? 0;
    incrementCounter("agentos_prompt_input_tokens_total", { provider: providerId }, promptTokens);
    if (cachedPromptTokens) {
      incrementCounter(
        "agentos_prompt_cache_read_tokens_total",
        { provider: providerId },
        cachedPromptTokens,
      );
    }
    if (cacheWritePromptTokens) {
      incrementCounter(
        "agentos_prompt_cache_write_tokens_total",
        { provider: providerId },
        cacheWritePromptTokens,
      );
    }
    yield {
      type: "usage",
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: usage.totalTokens ?? promptTokens + completionTokens,
        ...(cachedPromptTokens ? { cachedPromptTokens } : {}),
        ...(cacheWritePromptTokens ? { cacheWritePromptTokens } : {}),
        source: "provider",
      },
    };
  } catch {
    // The runner keeps its estimate when the provider does not report usage.
  }
}
