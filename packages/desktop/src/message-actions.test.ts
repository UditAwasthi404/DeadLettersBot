import { describe, expect, test } from "bun:test";
import {
  indexMessageContexts,
  linkCitations,
  retryTextFor,
  sourcesFromToolMessages,
  toggleReaction,
  toolsBeforeAnswer,
} from "./message-actions.ts";

const items = [
  { id: "u", role: "user", content: "What is the score?" },
  {
    id: "t",
    role: "tool",
    toolName: "SearchWeb result",
    content: JSON.stringify({
      results: [
        { title: "Live score", url: "https://www.espncricinfo.com/live" },
        { title: "Skip", url: "javascript:alert(1)" },
      ],
    }),
    runId: "run-1",
  },
  { id: "a", role: "assistant", content: "India are 142/3.", runId: "run-1" },
];

describe("message actions", () => {
  test("collects http sources and the prompt to retry", () => {
    const tools = toolsBeforeAnswer(items, "a");
    expect(sourcesFromToolMessages(tools)).toEqual([
      {
        title: "Live score",
        url: "https://www.espncricinfo.com/live",
        host: "espncricinfo.com",
      },
    ]);
    expect(retryTextFor(items, "a")).toBe("What is the score?");
    expect(retryTextFor(items, "u")).toBe("What is the score?");
  });

  test("links in-text markers to source chips and leaves code alone", () => {
    expect(linkCitations("India are 142/3. [1] See also [2].", 1)).toBe(
      "India are 142/3. [[1]](#source-1) See also [2].",
    );
    expect(linkCitations("```\nkeep [1]\n```\nAfter [1]", 1)).toBe(
      "```\nkeep [1]\n```\nAfter [[1]](#source-1)",
    );
  });

  test("toggles a reaction off when it is chosen twice", () => {
    expect(toggleReaction(null, "up")).toBe("up");
    expect(toggleReaction("up", "up")).toBeNull();
    expect(toggleReaction("up", "down")).toBe("down");
  });
});
test("indexMessageContexts matches the per-message lookups", () => {
  const rows = [
    { id: "a0", role: "assistant", content: "Hi" },
    { id: "u1", role: "user", content: "  first  " },
    { id: "t1", role: "tool", content: "{}" },
    { id: "t2", role: "tool", content: "{}", approval: {} },
    { id: "t3", role: "tool", content: "{}" },
    { id: "a1", role: "assistant", content: "One" },
    { id: "u2", role: "user", content: "   ", runId: "r2" },
    { id: "t4", role: "tool", content: "{}", runId: "r2" },
    { id: "a2", role: "assistant", content: "Two", runId: "r2" },
    { id: "t5", role: "tool", content: "{}", runId: "r2" },
    { id: "a1", role: "tool", content: "dup" },
  ];
  const index = indexMessageContexts(rows);
  for (const row of rows) {
    expect(index.get(row.id)?.tools).toEqual(toolsBeforeAnswer(rows, row.id));
    expect(index.get(row.id)?.retryText).toBe(retryTextFor(rows, row.id));
  }
});
