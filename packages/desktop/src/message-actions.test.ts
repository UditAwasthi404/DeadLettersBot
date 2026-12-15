import { describe, expect, test } from "bun:test";
import {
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