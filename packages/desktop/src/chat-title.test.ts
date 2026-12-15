import { describe, expect, test } from "bun:test";
import { chatTitleFromPrompt, messageSearchText, searchSnippet, splitHighlight, splitPinned } from "./chat-title.ts";

describe("chat titles", () => {
  test("turns a question into a short title", () => {
    expect(chatTitleFromPrompt("What is the score of IND vs SL today?")).toBe(
      "Score IND vs SL today",
    );
    expect(chatTitleFromPrompt("Use the computer browser to check the live score")).toBe(
      "Check live score",
    );
    expect(chatTitleFromPrompt("Hi")).toBe("Hi");
    expect(chatTitleFromPrompt("   ")).toBe("New chat");
  });

  test("finds a match inside an earlier message", () => {
    const text = messageSearchText([
      { role: "user", content: "What is the score of IND vs SL?" },
      { role: "tool", content: "ignored" },
      { role: "assistant", content: "India are 142/3." },
    ]);
    expect(text).toContain("IND vs SL");
    expect(text).toContain("ignored");
    expect(searchSnippet(text, "142")).toContain("142/3");
    expect(searchSnippet(text, "missing")).toBe("");
  });

  test("highlights matches and lifts pinned chats", () => {
    expect(splitHighlight("IND vs SL", "sl")).toEqual([
      { text: "IND vs ", match: false },
      { text: "SL", match: true },
    ]);
    const rows = [
      { id: "a", title: "A" },
      { id: "b", title: "B" },
      { id: "c", title: "C" },
    ];
    expect(splitPinned(rows, ["c", "a"]).pinned.map((row) => row.id)).toEqual(["c", "a"]);
    expect(splitPinned(rows, ["c", "a"]).rest.map((row) => row.id)).toEqual(["b"]);
  });
});