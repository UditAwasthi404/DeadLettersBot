import { describe, expect, test } from "bun:test";
import {
  formatRunClock,
  hideInspector,
  inspectorIsOpen,
  lastUserText,
  parseInspectorPreference,
  routineNameFromPrompt,
  showInspector,
  stepsSinceLastUser,
} from "./inspector-mode.ts";

describe("inspector mode", () => {
  test("stays closed until a run, then closes again", () => {
    expect(inspectorIsOpen({ preference: "auto", running: false, dismissed: false })).toBe(false);
    expect(inspectorIsOpen({ preference: "auto", running: true, dismissed: false })).toBe(true);
    expect(inspectorIsOpen({ preference: "auto", running: true, dismissed: true })).toBe(false);
    expect(inspectorIsOpen({ preference: "open", running: false, dismissed: true })).toBe(true);
    expect(inspectorIsOpen({ preference: "closed", running: true, dismissed: false })).toBe(false);
    expect(parseInspectorPreference("nope")).toBe("auto");
  });

  test("hide and show remember a pin without sticking a single dismiss", () => {
    expect(hideInspector({ preference: "auto", running: true })).toEqual({
      preference: "auto",
      dismissed: true,
    });
    expect(showInspector({ preference: "auto", running: true })).toEqual({
      preference: "auto",
      dismissed: false,
    });
    expect(showInspector({ preference: "auto", running: false })).toEqual({
      preference: "open",
      dismissed: false,
    });
    expect(hideInspector({ preference: "open", running: false })).toEqual({
      preference: "auto",
      dismissed: false,
    });
    expect(showInspector({ preference: "closed", running: true })).toEqual({
      preference: "auto",
      dismissed: false,
    });
  });

  test("names a routine from the last request and counts its steps", () => {
    expect(formatRunClock(65_000)).toBe("1:05");
    expect(routineNameFromPrompt("Use the computer browser to check the live score now")).toBe(
      "check the live score now",
    );
    expect(routineNameFromPrompt("   ")).toBe("Saved task");
    const items = [
      { role: "user", content: "Earlier" },
      { role: "tool" },
      { role: "user", content: "What is the score?" },
      { role: "tool" },
      { role: "tool" },
    ];
    expect(lastUserText(items)).toBe("What is the score?");
    expect(stepsSinceLastUser(items)).toBe(2);
  });
});
