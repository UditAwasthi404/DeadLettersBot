#!/usr/bin/env bun
/**
 * Measure Colab Fast against the configured NVIDIA and xAI models.
 * Prints only timings and tool outcomes observed in this run.
 *
 *   bun bench/colab-fast.ts
 *
 * Colab Fast needs COLAB_FAST_BASE_URL and COLAB_FAST_API_KEY from the notebook.
 * NVIDIA needs NVIDIA_API_KEY. xAI needs XAI_API_KEY.
 */

import { resolveProviderSpec } from "../packages/inference/src/provider-spec.ts";
import { streamProvider } from "../packages/inference/src/providers/complete.ts";
import type { InferenceStreamEvent, InferenceTool } from "../packages/inference/src/session.ts";
import { z } from "../packages/inference/node_modules/zod";

type Target = {
  id: "colab-fast" | "nvidia" | "xai";
  label: string;
};

const TARGETS: Target[] = [
  { id: "colab-fast", label: "Colab Fast" },
  { id: "nvidia", label: "NVIDIA" },
  { id: "xai", label: "xAI" },
];

const lookup: InferenceTool = {
  name: "lookup_code",
  description: "Return the verification code for a ticket id.",
  parameters: z.object({ ticket: z.string() }),
};

function configured(id: Target["id"]): boolean {
  if (id === "colab-fast") {
    return Boolean(process.env.COLAB_FAST_BASE_URL?.trim() && process.env.COLAB_FAST_API_KEY?.trim());
  }
  if (id === "nvidia") return Boolean(process.env.NVIDIA_API_KEY?.trim() || process.env.NGC_API_KEY?.trim());
  return Boolean(process.env.XAI_API_KEY?.trim());
}

async function measure(
  id: Target["id"],
  messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string; toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>; toolCallId?: string; name?: string }>,
  tools?: InferenceTool[],
) {
  const spec = resolveProviderSpec(id);
  const started = performance.now();
  let firstAt = 0;
  let text = "";
  let completionTokens = 0;
  const toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }> = [];
  for await (const event of streamProvider(spec, messages, tools) as AsyncIterable<InferenceStreamEvent>) {
    if ((event.type === "token" || event.type === "reasoning") && !firstAt) firstAt = performance.now();
    if (event.type === "token") text += event.delta;
    if (event.type === "toolCall") toolCalls.push(event.toolCall);
    if (event.type === "usage") completionTokens = event.usage.completionTokens;
  }
  const ended = performance.now();
  const decodeMs = firstAt ? Math.max(1, ended - firstAt) : 0;
  return {
    ttftMs: firstAt ? Math.round(firstAt - started) : null,
    tokensPerSecond:
      firstAt && completionTokens ? Math.round((completionTokens / (decodeMs / 1000)) * 10) / 10 : null,
    totalMs: Math.round(ended - started),
    text,
    toolCalls,
    completionTokens,
  };
}

function longContext(): string {
  const paragraph = "The archive ledger records one sealed letter, a date, and a short note. ";
  return `${paragraph.repeat(900)}\n\nReply with four short sentences confirming you read the ledger.`;
}

async function runTarget(target: Target): Promise<void> {
  console.log(`\n${target.label}`);
  if (!configured(target.id)) {
    console.log("skipped: provider is not configured");
    return;
  }

  const short = await measure(target.id, [
    { role: "system", content: "Answer in four short sentences." },
    { role: "user", content: "Describe rain." },
  ]);
  console.log(
    `short chat: ttft_ms=${short.ttftMs ?? "none"} tok_s=${short.tokensPerSecond ?? "none"} total_ms=${short.totalMs}`,
  );

  const long = await measure(target.id, [
    { role: "system", content: "Answer in four short sentences." },
    { role: "user", content: longContext() },
  ]);
  console.log(
    `long context: ttft_ms=${long.ttftMs ?? "none"} tok_s=${long.tokensPerSecond ?? "none"} total_ms=${long.totalMs}`,
  );

  const toolStarted = performance.now();
  const first = await measure(
    target.id,
    [
      { role: "system", content: "Call lookup_code with ticket A-17. Do not guess the code." },
      { role: "user", content: "What is the verification code for ticket A-17?" },
    ],
    [lookup],
  );
  const call = first.toolCalls.find((item) => item.name === "lookup_code");
  let toolOk = false;
  let toolTtft = first.ttftMs;
  let toolRate = first.tokensPerSecond;
  if (call) {
    const second = await measure(
      target.id,
      [
        { role: "system", content: "Call lookup_code with ticket A-17. Do not guess the code." },
        { role: "user", content: "What is the verification code for ticket A-17?" },
        { role: "assistant", content: "", toolCalls: [call] },
        {
          role: "tool",
          toolCallId: call.id,
          name: "lookup_code",
          content: JSON.stringify({ ticket: "A-17", code: "QX-441" }),
        },
      ],
      [lookup],
    );
    toolOk = second.text.includes("QX-441");
    toolTtft = second.ttftMs ?? toolTtft;
    toolRate = second.tokensPerSecond ?? toolRate;
  }
  console.log(
    `multi-step tool: ttft_ms=${toolTtft ?? "none"} tok_s=${toolRate ?? "none"} total_ms=${Math.round(performance.now() - toolStarted)} tool_ok=${toolOk}`,
  );
}

for (const target of TARGETS) {
  try {
    await runTarget(target);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`${target.label}: failed: ${message}`);
  }
}
