import { describe, expect, test } from "bun:test";
import { loadReadingExpectations, readGuestReadingMatrix } from "./windows-guest-reading.ts";

describe("guest reading matrix", () => {
  test("loads the independent 100-cell reading expectations", () => {
    const expected = loadReadingExpectations();
    expect(expected.length).toBeGreaterThanOrEqual(100);
    expect(expected.some((cell) => cell.screen === "native")).toBe(true);
    expect(expected.some((cell) => cell.screen === "chromium")).toBe(true);
  });

  test("refuses to collect live answers on this desktop", async () => {
    await expect(readGuestReadingMatrix()).rejects.toThrow(/virtual machine|AGENTOS_DISPOSABLE_GUEST|win32/);
  });
});
