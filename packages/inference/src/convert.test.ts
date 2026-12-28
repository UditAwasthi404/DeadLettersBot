import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import { createOpenAI } from "@ai-sdk/openai";
import { streamText } from "ai";
import { z } from "zod";
import { applyAnthropicCacheBreakpoints, toCoreMessages, toToolSet } from "./convert.ts";

describe("toCoreMessages", () => {
  test("lifts tool screenshots into a user image_url message on chat-completions wire", async () => {
    const validJpegBase64 = "/9j/4AAQSkZJRg==";
    const messages: ModelMessage[] = [
      { role: "user", content: "open obs and click start recording" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "c1", name: "HostComputer", args: { action: "screenshot" } },
          { id: "c2", name: "HostComputer", args: { action: "windows" } },
        ],
      },
      {
        role: "tool",
        toolCallId: "c1",
        name: "HostComputer",
        content: '{"ok":true,"summary":"Screenshot"}',
        images: [{ mediaType: "image/jpeg", data: validJpegBase64 }],
      },
      {
        role: "tool",
        toolCallId: "c2",
        name: "HostComputer",
        content: '{"ok":true,"windows":[]}',
      },
    ];

    const captured: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    const client = createOpenAI({
      apiKey: "test",
      baseURL: "https://example.test/v1",
      fetch: async (_url, init) => {
        captured.push(JSON.parse(String(init?.body ?? "{}")));
        throw new Error("captured");
      },
    });

    try {
      const stream = streamText({
        model: client.chat("grok-4"),
        messages: toCoreMessages(messages, { wire: "chat" }),
      });
      for await (const _ of stream.fullStream) {
      }
    } catch {
      // expected capture stop
    }

    const wireMessages = captured[0]?.messages ?? [];
    expect(wireMessages.map((m: Record<string, unknown>) => m.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
      "user",
    ]);
    expect(wireMessages[2]?.content).toBe('{"ok":true,"summary":"Screenshot"}');
    expect(wireMessages[3]?.content).toBe('{"ok":true,"windows":[]}');
    const visionUser = wireMessages[4] as {
      role: string;
      content: Array<{ type: string; image_url?: { url: string } }>;
    };
    expect(visionUser.content[1]).toEqual({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${validJpegBase64}` },
    });
  });

  test("moves a note placed between a tool call and its result after the results", async () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "search wikipedia" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { id: "c1", name: "HostComputer", args: { action: "click" } },
          { id: "c2", name: "HostComputer", args: { action: "type" } },
        ],
      },
      { role: "user", content: "[AgentOS runtime] replan" },
      { role: "tool", toolCallId: "c1", name: "HostComputer", content: "clicked" },
      { role: "tool", toolCallId: "c2", name: "HostComputer", content: "typed" },
      { role: "user", content: "next" },
    ];
    const core = toCoreMessages(messages, { wire: "chat" });
    expect(core.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "user", "user"]);
    expect(core[4]?.content).toBe("[AgentOS runtime] replan");
    expect(core[5]?.content).toBe("next");

    let sent = false;
    const client = createOpenAI({
      apiKey: "test",
      baseURL: "https://example.test/v1",
      fetch: async () => {
        sent = true;
        throw new Error("captured");
      },
    });
    const stream = streamText({ model: client.chat("grok-4"), messages: core, maxRetries: 0 });
    for await (const _ of stream.fullStream) {
    }
    expect(sent).toBe(true);
  });

  test("prunes older tool screenshots beyond the most recent two", () => {
    const messages: ModelMessage[] = [1, 2, 3].flatMap((n): ModelMessage[] => [
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: `c${n}`, name: "HostComputer", args: { action: "screenshot" } }],
      },
      {
        role: "tool",
        toolCallId: `c${n}`,
        name: "HostComputer",
        content: `shot-${n}`,
        images: [{ mediaType: "image/jpeg", data: `SU1H${n}===` }],
      },
    ]);

    const core = toCoreMessages(messages, { wire: "chat" });
    const serialized = JSON.stringify(core);
    expect(serialized).not.toContain("SU1H1===");
    expect(serialized).toContain("Earlier screenshot omitted");
    expect(serialized).toContain("SU1H2===");
    expect(serialized).toContain("SU1H3===");
  });

  test("marks Anthropic system prompt with 1h TTL, last tool with 1h TTL, and rolling prefix with 5m ephemeral", () => {
    const messages: ModelMessage[] = [
      { role: "system", content: "S".repeat(320) },
      { role: "user", content: "first instruction" },
      { role: "assistant", content: "ack", toolCalls: [{ id: "t1", name: "Computer", args: {} }] },
      { role: "tool", toolCallId: "t1", name: "Computer", content: "step 1 ok" },
      { role: "assistant", content: "next", toolCalls: [{ id: "t2", name: "Computer", args: {} }] },
      { role: "tool", toolCallId: "t2", name: "Computer", content: "step 2 ok" },
    ];
    const marked = applyAnthropicCacheBreakpoints(toCoreMessages(messages), "1h");
    expect(marked[0]?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
    });
    expect(marked[3]?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
    expect(marked[5]?.providerOptions).toBeUndefined();

    const toolSet = toToolSet(
      [
        { name: "First", description: "first", parameters: z.object({}) },
        { name: "Last", description: "last", parameters: z.object({}) },
      ],
      { anthropicCacheTtl: "1h" },
    );
    expect((toolSet?.First as { providerOptions?: unknown })?.providerOptions).toBeUndefined();
    expect((toolSet?.Last as { providerOptions?: unknown })?.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral", ttl: "1h" } },
    });
  });
});
