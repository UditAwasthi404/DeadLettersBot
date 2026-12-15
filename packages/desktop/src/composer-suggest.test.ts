import { describe, expect, test } from "bun:test";
import {
  activeToken,
  applyToken,
  filterMentions,
  filterSlash,
  withComposerMode,
} from "./composer-suggest.ts";

describe("composer suggestions", () => {
  test("reads a slash or mention at the caret", () => {
    expect(activeToken("/comp", 5)).toMatchObject({ kind: "slash", query: "comp", start: 0 });
    expect(activeToken("hello @de", 9)).toMatchObject({ kind: "mention", query: "de", start: 6 });
    expect(activeToken("hello", 5)).toBeNull();
  });

  test("filters slash commands and replaces the token", () => {
    expect(filterSlash("c").map((item) => item.id)).toEqual(["computer", "clear"]);
    const token = activeToken("/model", 6);
    expect(token && applyToken("/model please", token, 6, "")).toEqual({
      text: " please",
      caret: 0,
    });
  });

  test("filters agent and file mentions", () => {
    const matches = filterMentions("score", [
      { id: "a", label: "Research", hint: "Agent" },
      { id: "b", label: "ind-sl-score.pdf", hint: "File" },
    ]);
    expect(matches.map((item) => item.insert)).toEqual(["@ind-sl-score.pdf "]);
  });

  test("marks a computer-mode send so search does not hide the browser", () => {
    expect(withComposerMode("what is the score", "computer")).toMatch(/computer browser/);
    expect(withComposerMode("open the browser and check", "computer")).toBe(
      "open the browser and check",
    );
    expect(withComposerMode("what is the score", "chat")).toBe("what is the score");
  });
});
