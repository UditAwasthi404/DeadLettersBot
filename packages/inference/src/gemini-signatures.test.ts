import { beforeEach, describe, expect, test } from "bun:test";
import {
  SKIP_THOUGHT_SIGNATURE,
  attachThoughtSignatures,
  createGeminiSignatureFetch,
  resetThoughtSignatures,
} from "./providers/gemini-signatures.ts";

const MODEL = "gemini-3.5-flash-lite";

function request(...ids: string[]): string {
  return JSON.stringify({
    messages: [
      { role: "user", content: "hi" },
      {
        role: "assistant",
        tool_calls: ids.map((id) => ({ id, type: "function", function: { name: "SearchWeb" } })),
      },
    ],
  });
}

function signaturesOf(body: string): Array<string | undefined> {
  return JSON.parse(body).messages[1].tool_calls.map(
    (call: { extra_content?: { google?: { thought_signature?: string } } }) =>
      call.extra_content?.google?.thought_signature,
  );
}

describe("Gemini thought signatures", () => {
  beforeEach(() => resetThoughtSignatures());

  test("adds the skip placeholder to tool calls from other models", () => {
    expect(signaturesOf(attachThoughtSignatures(request("a", "b"), MODEL))).toEqual([
      SKIP_THOUGHT_SIGNATURE,
      undefined,
    ]);
  });

  test("leaves requests without tool calls untouched", () => {
    const body = JSON.stringify({ messages: [{ role: "user", content: "hi" }] });
    expect(attachThoughtSignatures(body, MODEL)).toBe(body);
  });

  test("remembers signatures from a streamed response and sends them back", async () => {
    const sent: string[] = [];
    const sse = `data: ${JSON.stringify({
      choices: [
        {
          delta: {
            tool_calls: [{ id: "call_1", extra_content: { google: { thought_signature: "sig" } } }],
          },
        },
      ],
    })}\n\ndata: [DONE]\n\n`;
    const base = (async (_input: unknown, init?: RequestInit) => {
      sent.push(String(init?.body));
      const bytes = new TextEncoder().encode(sse);
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, 20));
            controller.enqueue(bytes.slice(20));
            controller.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as unknown as typeof fetch;
    const gemini = createGeminiSignatureFetch(MODEL, base);
    const first = await gemini("https://example.test", { method: "POST", body: "{}" });
    const text = await first.text();
    const chunk = JSON.parse(text.split("\n")[0]?.slice(5) ?? "");
    expect(chunk.choices[0].delta.tool_calls[0].index).toBe(0);
    expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
    await gemini("https://example.test", { method: "POST", body: request("call_1") });
    expect(signaturesOf(sent[1] ?? "")).toEqual(["sig"]);
    expect(signaturesOf(attachThoughtSignatures(request("call_1"), "other-model"))).toEqual([
      SKIP_THOUGHT_SIGNATURE,
    ]);
  });
});
