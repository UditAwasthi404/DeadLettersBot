import { describe, expect, test } from "bun:test";
import { narrateTool } from "./plain-english.ts";

describe("plain english narration", () => {
  test("maps host launch and password handoff", () => {
    expect(narrateTool("HostComputer", { action: "launch", query: "Notepad" })).toBe(
      "Opening Notepad…",
    );
    expect(narrateTool("SecureHandoff", {})).toBe("Paused for password input…");
  });
});
