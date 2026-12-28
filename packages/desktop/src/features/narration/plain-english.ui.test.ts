import { describe, expect, it } from "vitest";
import { narrateLabel, narrateStep, narrateTool } from "./plain-english.ts";

describe("plain-English step narration", () => {
  it("translates browser and host actions into human status lines", () => {
    expect(narrateTool("BrowserNavigate", { url: "https://example.com/login" })).toBe(
      "Opening example.com…",
    );
    expect(narrateStep({ toolName: "BrowserNavigate" })).toBe("Opening browser…");
    expect(narrateTool("BrowserClick", { query: "Sign in" })).toBe("Clicking Sign in…");
    expect(narrateTool("HostComputer", { action: "launch", query: "Notepad" })).toBe(
      "Opening Notepad…",
    );
    expect(narrateTool("HostComputer", { action: "type", text: "DeadLettersBot is ready." })).toBe(
      "Typing one line…",
    );
  });

  it("names password pauses and stop states", () => {
    expect(narrateStep({ paused: true, pauseReason: "password" })).toBe(
      "Paused for password input…",
    );
    expect(narrateTool("SecureHandoff", {})).toBe("Paused for password input…");
    expect(narrateLabel("Paused for password input")).toBe("Paused for password input…");
    expect(narrateStep({ stopped: true })).toBe("Stopped.");
  });
});
