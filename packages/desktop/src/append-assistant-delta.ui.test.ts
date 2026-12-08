import { describe, expect, it } from "vitest";
import { appendAssistantDelta } from "./append-assistant-delta.ts";

describe("appendAssistantDelta", () => {
  it("appends to the last assistant after the last tool of the run", () => {
    const items = [
      { id: "u", role: "user" as const, content: "hi", runId: "r1" },
      { id: "a1", role: "assistant" as const, content: "mid", runId: "r1" },
      { id: "t1", role: "tool" as const, content: "{}", runId: "r1" },
      { id: "a2", role: "assistant" as const, content: "Hello", runId: "r1" },
    ];
    const next = appendAssistantDelta(items, { runId: "r1", text: " world" }, () => "new");
    expect(next.map((item) => `${item.id}:${item.content}`)).toEqual([
      "u:hi",
      "a1:mid",
      "t1:{}",
      "a2:Hello world",
    ]);
  });

  it("pushes a new assistant when only pre-tool assistants exist", () => {
    const items = [
      { id: "a1", role: "assistant" as const, content: "mid", runId: "r1" },
      { id: "t1", role: "tool" as const, content: "{}", runId: "r1" },
    ];
    const next = appendAssistantDelta(items, { runId: "r1", text: "final" }, () => "a2");
    expect(next.at(-1)).toMatchObject({ id: "a2", role: "assistant", content: "final" });
  });
});
