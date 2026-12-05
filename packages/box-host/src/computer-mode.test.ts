import { describe, expect, test } from "bun:test";
import {
  COMPUTER_MODE_BLOCKED_TOOLS,
  browserFailureMessage,
  computerModeBlockReason,
  countBrowserActions,
  detectFallbacks,
  enforceHonestSummary,
  filterCatalogForComputerMode,
  honestReportNotes,
  isBrowserDisconnectError,
  isComputerModeTask,
  successfulNavigateCount,
} from "./computer-mode.ts";

describe("computer mode policy", () => {
  test("detects computer/browser tasks including the BBC briefing phrasing", () => {
    expect(
      isComputerModeTask(
        "Use your computer to open https://www.bbc.com/news/technology in the browser, open each story in its own tab, scroll, read, write briefing.html",
      ),
    ).toBe(true);
    expect(isComputerModeTask("what is 2+2?")).toBe(false);
  });

  test("blocks fetch and disk-write substitutes", () => {
    expect(computerModeBlockReason("FetchURL")).toMatch(/cannot substitute/);
    expect(computerModeBlockReason("WriteFile")).toMatch(/WriteFile/);
    expect(computerModeBlockReason("Computer")).toBeNull();
    expect(COMPUTER_MODE_BLOCKED_TOOLS.has("SearchWeb")).toBe(true);
  });

  test("filters catalog in computer mode", () => {
    const catalog = [
      { name: "Computer" },
      { name: "FetchURL" },
      { name: "WriteFile" },
      { name: "SendToUser" },
    ];
    expect(filterCatalogForComputerMode(catalog, true).map((tool) => tool.name)).toEqual([
      "Computer",
      "SendToUser",
    ]);
    expect(filterCatalogForComputerMode(catalog, false)).toHaveLength(4);
  });

  test("counts real browser actions and navigates", () => {
    const log = [
      { name: "Computer", args: { action: "navigate", url: "https://example.com" }, ok: true },
      { name: "Computer", args: { action: "new_tab" }, ok: true },
      { name: "Computer", args: { action: "scroll" }, ok: true },
      { name: "FetchURL", args: { url: "https://example.com" }, ok: true },
      { name: "Computer", args: { action: "navigate" }, ok: false, error: "browser page not connected" },
    ];
    expect(countBrowserActions(log)).toBe(3);
    expect(successfulNavigateCount(log)).toBe(1);
    expect(detectFallbacks(log)).toEqual([
      "Fallback used: FetchURL instead of browser navigate",
    ]);
  });

  test("fail-loud honesty when browser never worked and summary claims success", () => {
    const log = [
      {
        name: "Computer",
        args: { action: "navigate" },
        ok: false,
        error: "browser page not connected",
      },
      { name: "FetchURL", args: { url: "https://example.com" }, ok: true },
      { name: "WriteFile", args: { path: "briefing.html" }, ok: true },
    ];
    const notes = honestReportNotes("Done — briefing is ready after reading the stories.", log);
    expect(notes.some((note) => note.includes("Fallback used: FetchURL"))).toBe(true);
    expect(notes.some((note) => note.includes("WriteFile"))).toBe(true);
    expect(notes.some((note) => /couldn't connect|Claimed browser/i.test(note))).toBe(true);
    const quoted = honestReportNotes('The headline was "AI story 1".', [
      { name: "Computer", args: { action: "read" }, ok: true, result: "AI story 2" },
    ]);
    expect(quoted.some((note) => note.includes("was not in the observed page state"))).toBe(true);

    const enforced = enforceHonestSummary("All done!", log, {
      computerMode: true,
      browserConnectFailed: "browser page not connected",
    });
    expect(enforced.blocked).toBe(true);
    expect(enforced.content).toContain(browserFailureMessage("browser page not connected"));
    expect(enforced.content).toMatch(/did not complete this through a substitute path/i);
  });

  test("detects disconnect-style errors for reconnect", () => {
    expect(isBrowserDisconnectError({ error: "browser page not connected" })).toBe(true);
    expect(isBrowserDisconnectError({ error: "Target closed" })).toBe(true);
    expect(
      isBrowserDisconnectError({ error: browserFailureMessage("CDP endpoint refused") }),
    ).toBe(true);
    expect(isBrowserDisconnectError({ error: "element not found" })).toBe(false);
  });
});
