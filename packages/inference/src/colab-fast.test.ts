import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { resetDecisionState } from "./decision-router.ts";
import { FallbackSession, resetBenchedProviders } from "./fallback.ts";
import { resolveProviderSpec, resolvedProviderNames } from "./provider-spec.ts";
import { ColabFastSession } from "./providers/colab-fast.ts";
import { resetColabFastReasoning } from "./providers/colab-fast-wire.ts";
import { MockSession } from "./providers/mock.ts";
import type { InferenceStreamEvent, InferenceTool } from "./session.ts";

const MODEL = "RadixArk/Qwen4-35B-A3B-NVFP4";

function chunk(delta: Record<string, unknown>, finish: string | null = null): string {
  return `data: ${JSON.stringify({
    id: "chatcmpl-colab",
    object: "chat.completion.chunk",
    created: 1,
    model: MODEL,
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`;
}

function sse(parts: string[]): Response {
  return new Response(parts.join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
}

async function collect(stream: AsyncIterable<InferenceStreamEvent>): Promise<InferenceStreamEvent[]> {
  const events: InferenceStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("Colab Fast provider", () => {
  const servers: Array<{ stop: (closeActiveConnections?: boolean) => void }> = [];
  const previous = {
    url: process.env.COLAB_FAST_BASE_URL,
    key: process.env.COLAB_FAST_API_KEY,
    effort: process.env.COLAB_FAST_REASONING_EFFORT,
  };

  afterEach(() => {
    for (const server of servers) server.stop(true);
    servers.length = 0;
    resetColabFastReasoning();
    resetBenchedProviders();
    resetDecisionState();
    if (previous.url === undefined) delete process.env.COLAB_FAST_BASE_URL;
    else process.env.COLAB_FAST_BASE_URL = previous.url;
    if (previous.key === undefined) delete process.env.COLAB_FAST_API_KEY;
    else process.env.COLAB_FAST_API_KEY = previous.key;
    if (previous.effort === undefined) delete process.env.COLAB_FAST_REASONING_EFFORT;
    else process.env.COLAB_FAST_REASONING_EFFORT = previous.effort;
  });

  function listen(handler: (request: Request) => Response | Promise<Response>) {
    const server = Bun.serve({ port: 0, fetch: handler });
    servers.push(server);
    process.env.COLAB_FAST_BASE_URL = `http://127.0.0.1:${server.port}`;
    process.env.COLAB_FAST_API_KEY = "session-key";
    process.env.COLAB_FAST_REASONING_EFFORT = "none";
    return server;
  }

  test("defaults reasoning off and stays out of the automatic chain", () => {
    const spec = resolveProviderSpec("colab-fast", {
      COLAB_FAST_BASE_URL: "https://example.trycloudflare.com",
      COLAB_FAST_API_KEY: "session-key",
      INFERENCE_REASONING_EFFORT: "high",
    });
    expect(spec.model).toBe(MODEL);
    expect(spec.baseURL).toBe("https://example.trycloudflare.com/v1");
    expect(spec.reasoningEffort).toBe("none");
    expect(
      resolvedProviderNames({
        INFERENCE_PROVIDERS: "xai",
        XAI_API_KEY: "x",
        COLAB_FAST_BASE_URL: "https://example.trycloudflare.com",
        COLAB_FAST_API_KEY: "session-key",
      }),
    ).toEqual(["xai"]);
  });

  test("streams tokens before the mock response finishes", async () => {
    let finishedAt = 0;
    listen(() => {
      const stream = new ReadableStream({
        async start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(encoder.encode(chunk({ role: "assistant", content: "Hel" })));
          await Bun.sleep(180);
          controller.enqueue(encoder.encode(chunk({ content: "lo" }, "stop")));
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          finishedAt = performance.now();
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    });
    const session = new ColabFastSession("main", resolveProviderSpec("colab-fast"));
    let firstAt = 0;
    let text = "";
    for await (const event of session.streamComplete([{ role: "user", content: "hi" }])) {
      if (event.type === "token") {
        if (!firstAt) firstAt = performance.now();
        text += event.delta;
      }
    }
    expect(text).toBe("Hello");
    expect(firstAt).toBeGreaterThan(0);
    expect(finishedAt - firstAt).toBeGreaterThan(80);
  });

  test("returns parallel tool calls and sends sampling fields", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    listen(async (request) => {
      expect(request.headers.get("authorization")).toBe("Bearer session-key");
      bodies.push((await request.json()) as Record<string, unknown>);
      return sse([
        chunk({
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_a",
              type: "function",
              function: { name: "lookup", arguments: "{\"q\":\"one\"}" },
            },
            {
              index: 1,
              id: "call_b",
              type: "function",
              function: { name: "lookup", arguments: "{\"q\":\"two\"}" },
            },
          ],
        }),
        chunk({}, "tool_calls"),
      ]);
    });
    const tools: InferenceTool[] = [
      {
        name: "lookup",
        description: "Look up a value",
        parameters: z.object({ q: z.string() }),
      },
    ];
    const session = new ColabFastSession("main", resolveProviderSpec("colab-fast"));
    const events = await collect(session.streamComplete([{ role: "user", content: "look both up" }], tools));
    const calls = events.filter((event) => event.type === "toolCall");
    expect(calls).toHaveLength(2);
    expect(bodies[0]?.top_k).toBe(20);
    expect(bodies[0]?.reasoning_effort).toBe("none");
    expect(bodies[0]?.parallel_tool_calls).toBe(true);
    const kwargs = bodies[0]?.chat_template_kwargs as { enable_thinking?: boolean };
    expect(kwargs.enable_thinking).toBe(false);
  });

  test("sends earlier reasoning back when thinking is on", async () => {
    const bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
    let turn = 0;
    listen(async (request) => {
      bodies.push((await request.json()) as { messages?: Array<Record<string, unknown>> });
      turn += 1;
      if (turn === 1) {
        return sse([
          chunk({ role: "assistant", reasoning_content: "check the id" }),
          chunk({
            tool_calls: [
              {
                index: 0,
                id: "call_reason",
                type: "function",
                function: { name: "lookup", arguments: "{\"q\":\"id\"}" },
              },
            ],
          }),
          chunk({}, "tool_calls"),
        ]);
      }
      return sse([chunk({ role: "assistant", content: "done" }, "stop")]);
    });
    process.env.COLAB_FAST_REASONING_EFFORT = "low";
    const tools: InferenceTool[] = [
      { name: "lookup", description: "Look up a value", parameters: z.object({ q: z.string() }) },
    ];
    const session = new ColabFastSession("main", resolveProviderSpec("colab-fast"));
    const first = await collect(session.streamComplete([{ role: "user", content: "find it" }], tools));
    expect(first.some((event) => event.type === "reasoning" && event.delta.includes("check the id"))).toBe(true);
    const firstKwargs = bodies[0] as { chat_template_kwargs?: { enable_thinking?: boolean } };
    expect(firstKwargs.chat_template_kwargs?.enable_thinking).toBe(true);
    await collect(
      session.streamComplete(
        [
          { role: "user", content: "find it" },
          {
            role: "assistant",
            content: "",
            toolCalls: [{ id: "call_reason", name: "lookup", args: { q: "id" } }],
          },
          { role: "tool", toolCallId: "call_reason", name: "lookup", content: "42" },
        ],
        tools,
      ),
    );
    const assistant = bodies[1]?.messages?.find((message) => message.role === "assistant");
    expect(assistant?.reasoning_content).toBe("check the id");
  });

  test("aborts the in-flight request", async () => {
    listen(() => {
      const stream = new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode(chunk({ role: "assistant", content: "slow" })));
          await Bun.sleep(2_000);
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    });
    const session = new ColabFastSession("main", resolveProviderSpec("colab-fast"));
    const controller = new AbortController();
    const started = performance.now();
    const pending = collect(
      session.streamComplete([{ role: "user", content: "wait" }], undefined, controller.signal),
    );
    await Bun.sleep(40);
    controller.abort();
    await expect(pending).rejects.toThrow();
    expect(performance.now() - started).toBeLessThan(1_500);
  });

  test("falls back before the first token and does not switch after a tool call", async () => {
    let colabCalls = 0;
    listen(() => {
      colabCalls += 1;
      if (colabCalls === 1) return new Response("unavailable", { status: 503 });
      return sse([
        chunk({
          role: "assistant",
          tool_calls: [
            {
              index: 0,
              id: "call_once",
              type: "function",
              function: { name: "lookup", arguments: "{\"q\":\"once\"}" },
            },
          ],
        }),
        chunk({}, "tool_calls"),
      ]);
    });
    const colab = new ColabFastSession("main", resolveProviderSpec("colab-fast"));
    const backup = new MockSession("main");
    const fallback = new FallbackSession("main", [colab, backup], 2_000);
    const recovered = await collect(fallback.streamComplete([{ role: "user", content: "hello" }]));
    expect(fallback.lastAnsweredBy).toBe("mock");
    expect(recovered.some((event) => event.type === "token")).toBe(true);
    expect(colabCalls).toBe(1);
    resetDecisionState();

    const tools: InferenceTool[] = [
      { name: "lookup", description: "Look up a value", parameters: z.object({ q: z.string() }) },
    ];
    const second = new FallbackSession("main", [colab, backup], 2_000);
    const events = await collect(second.streamComplete([{ role: "user", content: "use the tool" }], tools));
    expect(second.lastAnsweredBy).toBe("colab-fast");
    expect(events.filter((event) => event.type === "toolCall")).toHaveLength(1);
    expect(colabCalls).toBe(2);
  });
});
