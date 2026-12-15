import { describe, expect, test } from "bun:test";
import {
  COMPUTER_MODE_BLOCKED_TOOLS,
  MAX_UNVERIFIED_TURN_HOLDS,
  TRUNCATED_SNAPSHOT_NUDGE,
  UNVERIFIED_TURN_NUDGE,
  browserFailureMessage,
  computerModeBlockReason,
  computerResultFlags,
  countBrowserActions,
  detectFallbacks,
  enforceHonestSummary,
  filterCatalogForComputerMode,
  honestReportNotes,
  isBrowserDisconnectError,
  isComputerModeTask,
  isSiteEscapeAnswer,
  latestComputerVerdict,
  listAnswerIncomplete,
  shouldHoldTurnForUnverified,
  shouldNudgeTruncatedSnapshot,
  successfulNavigateCount,
  summaryClaimsSuccess,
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
      {
        name: "Computer",
        args: { action: "navigate" },
        ok: false,
        error: "browser page not connected",
      },
    ];
    expect(countBrowserActions(log)).toBe(3);
    expect(successfulNavigateCount(log)).toBe(1);
    expect(detectFallbacks(log)).toEqual(["Fallback used: FetchURL instead of browser navigate"]);
  });

  test("HostComputer on the real PC is computer work, not a failed VM browser run", () => {
    const log = [
      { name: "HostComputer", args: { action: "screenshot" }, ok: true, resultOk: true },
      { name: "HostComputer", args: { action: "type", text: "hello" }, ok: true, resultOk: true },
    ];
    const enforced = enforceHonestSummary(
      "Opened Notepad on the desktop and typed the test line.",
      log,
      { computerMode: true },
    );
    expect(enforced.content).not.toMatch(/couldn't finish the computer task in the real browser/);
    expect(enforced.content).toMatch(/Notepad/);
    expect(enforced.blocked).toBe(false);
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
    expect(isBrowserDisconnectError({ error: browserFailureMessage("CDP endpoint refused") })).toBe(
      true,
    );
    expect(isBrowserDisconnectError({ error: "element not found" })).toBe(false);
  });

  test("blocks endTurn when the last Computer action was unverified", () => {
    const log = [
      {
        name: "Computer",
        args: { action: "navigate", url: "https://example.com" },
        ok: true,
        verified: true,
        result: "Example Domain",
      },
      {
        name: "Computer",
        args: { action: "click", ref: "@e3" },
        ok: true,
        verified: false,
        result: "no change",
      },
    ];
    const enforced = enforceHonestSummary("Done — clicked the link.", log, {
      computerMode: true,
    });
    expect(enforced.blocked).toBe(true);
    expect(enforced.content).toMatch(/not verified/i);
  });

  test("blocks endTurn when a later Computer row omits verified but an earlier check failed", () => {
    const log = [
      {
        name: "Computer",
        args: { action: "navigate", url: "https://example.com" },
        ok: true,
        verified: true,
        result: "Example Domain",
      },
      {
        name: "Computer",
        args: { action: "click", ref: "@e3" },
        ok: true,
        verified: false,
        result: "no change",
      },
      {
        name: "Computer",
        args: { action: "screenshot" },
        ok: true,
        result: "The screen was just captured.",
      },
    ];
    const enforced = enforceHonestSummary("Done — clicked the link.", log, {
      computerMode: true,
    });
    expect(enforced.blocked).toBe(true);
    expect(enforced.content).toMatch(/not verified/i);
  });

  test("allows endTurn when the latest explicit Computer verified flag is true", () => {
    const log = [
      {
        name: "Computer",
        args: { action: "click", ref: "@e3" },
        ok: true,
        verified: false,
        result: "no change",
      },
      {
        name: "Computer",
        args: { action: "navigate", url: "https://example.com" },
        ok: true,
        verified: true,
        result: "Example Domain",
      },
      {
        name: "Computer",
        args: { action: "screenshot" },
        ok: true,
        result: "cached",
      },
    ];
    const enforced = enforceHonestSummary("Done — clicked the link.", log, {
      computerMode: true,
    });
    expect(enforced.blocked).toBe(false);
    expect(enforced.notes.some((note) => /not verified/i.test(note))).toBe(false);
  });

  test("an omitted verified flag is unknown, not failed: only success claims are held", () => {
    const log = [
      {
        name: "Computer",
        args: { action: "navigate", url: "https://example.com" },
        ok: true,
        result: "Example Domain",
      },
    ];
    const neutral = enforceHonestSummary("The page title reads Example Domain.", log, {
      computerMode: true,
    });
    expect(neutral.blocked).toBe(false);
    const claimed = enforceHonestSummary("Done — clicked the link.", log, { computerMode: true });
    expect(claimed.blocked).toBe(true);
    expect(claimed.unverified).toBe(true);
    expect(claimed.notes.some((note) => /did not report verified/.test(note))).toBe(true);
    expect(claimed.notes.some((note) => /failed/.test(note))).toBe(false);
  });
});

describe("honest endTurn walk-back", () => {
  const navigated = {
    name: "Computer",
    args: { action: "navigate", url: "https://example.com/form" },
    ok: true,
    verified: true,
    result: "Example form",
  };
  const missedClick = {
    name: "Computer",
    args: { action: "click", ref: "@e3" },
    ok: true,
    verified: false,
    result: "no change",
  };
  const opts = { computerMode: true };

  test("wait, zoom, and look without expect do not launder an earlier verified:false", () => {
    for (const action of ["wait", "zoom", "look", "scroll"]) {
      const enforced = enforceHonestSummary(
        "Done — submitted the form.",
        [navigated, missedClick, { name: "Computer", args: { action }, ok: true, verified: true }],
        opts,
      );
      expect(enforced.blocked).toBe(true);
      expect(enforced.content).toMatch(/not verified/i);
    }
  });

  test("an observation with expect is a real check and can prove the result", () => {
    const proved = enforceHonestSummary(
      "Done — submitted the form.",
      [
        navigated,
        missedClick,
        {
          name: "Computer",
          args: { action: "snapshot", expect: "Thanks" },
          ok: true,
          verified: true,
        },
      ],
      opts,
    );
    expect(proved.blocked).toBe(false);
    const waited = enforceHonestSummary(
      "Done — submitted the form.",
      [
        navigated,
        missedClick,
        { name: "Computer", args: { action: "wait_for", text: "Thanks" }, ok: true },
      ],
      opts,
    );
    expect(waited.blocked).toBe(false);
    const missed = enforceHonestSummary(
      "Done — submitted the form.",
      [
        navigated,
        {
          name: "Computer",
          args: { action: "wait_for", text: "Thanks" },
          ok: false,
          error: "Did not see Thanks",
        },
      ],
      opts,
    );
    expect(missed.blocked).toBe(true);
  });

  test("plan rows never judge the task, even with verified:false", () => {
    const enforced = enforceHonestSummary(
      "Done — read the page.",
      [
        navigated,
        { name: "Computer", args: { action: "plan", plan: "1. read" }, ok: true, verified: false },
      ],
      opts,
    );
    expect(enforced.blocked).toBe(false);
  });

  test("a failed step that omits verified supersedes an older verified:true", () => {
    const failedSubmit = {
      name: "Computer",
      args: { action: "click", ref: "@e9", query: "Submit" },
      ok: false,
      error: "submit blocked: form values mismatch",
    };
    const claimed = enforceHonestSummary(
      "Done — submitted the form.",
      [navigated, failedSubmit],
      opts,
    );
    expect(claimed.blocked).toBe(true);
    expect(claimed.unverified).toBe(true);
    expect(claimed.notes.some((note) => /\(click\) failed/.test(note))).toBe(true);
    expect(claimed.notes.some((note) => /couldn't connect/i.test(note))).toBe(false);

    const okFalse = enforceHonestSummary(
      "Purchase complete — order placed.",
      [
        navigated,
        { name: "Computer", args: { action: "click", ref: "@e4" }, ok: true, resultOk: false },
      ],
      opts,
    );
    expect(okFalse.blocked).toBe(true);
  });

  test('rejects "full list on the site" data-extraction escapes', () => {
    expect(
      isSiteEscapeAnswer("Found 100 listings for node.js on Indeed. The full list is on the site."),
    ).toBe(true);
    const note = listAnswerIncomplete(
      "Found 100 listings for node.js. The full list is on the site.",
      "find me 10 NestJS internships",
    );
    expect(note).toMatch(/thin answer|incomplete list/i);
    const enforced = enforceHonestSummary(
      "Found 100 listings for node.js. The full list is on the site.",
      [
        {
          name: "Computer",
          args: { action: "navigate", url: "https://indeed.com" },
          ok: true,
          verified: true,
          result: "Indeed",
        },
      ],
      { computerMode: true, userPrompt: "find me 10 NestJS internships" },
    );
    expect(enforced.blocked).toBe(true);
    expect(enforced.content).toMatch(/site|rows/i);
  });

  test("nudges when giving up on a truncated snapshot", () => {
    expect(TRUNCATED_SNAPSHOT_NUDGE).toMatch(/page/i);
    expect(
      shouldNudgeTruncatedSnapshot({
        summary: "Accessibility tree only shows sponsored ads, cannot extract top 3. Stopped.",
        endTurn: true,
        computerMode: true,
        holds: 0,
        log: [
          {
            name: "Computer",
            args: { action: "snapshot" },
            ok: true,
            result:
              '[text] snapshot s1 page 1/4\n@e1 link "Sponsored"\nPAGE 1/4, more content below: call snapshot with page=2 or scroll',
          },
        ],
      }),
    ).toBe(true);
  });

  test("honest failure admissions end the turn instead of looping", () => {
    for (const summary of [
      "I couldn't submit the form: the date field would not take 2026-12-15. The other fields are filled.",
      "I was unable to verify the order; nothing was purchased.",
      "The click did not change anything, so the form is not submitted yet.",
    ]) {
      expect(summaryClaimsSuccess(summary)).toBe(false);
      const enforced = enforceHonestSummary(summary, [navigated, missedClick], opts);
      expect(enforced.blocked).toBe(false);
    }
    expect(
      summaryClaimsSuccess("Done! I couldn't find a cheaper flight, but booked this one."),
    ).toBe(true);
    expect(summaryClaimsSuccess("I have not done the submission yet.")).toBe(false);
    expect(summaryClaimsSuccess("Here are the three headlines on the page.")).toBe(false);
  });

  test("set_field and fill_form readback counts as their verdict", () => {
    const filled = enforceHonestSummary(
      "Filled the form.",
      [
        navigated,
        missedClick,
        { name: "Computer", args: { action: "fill_form", mapping: { Name: "Ada" } }, ok: true },
      ],
      opts,
    );
    expect(filled.blocked).toBe(false);
    const failed = enforceHonestSummary(
      "Filled the form.",
      [
        navigated,
        {
          name: "Computer",
          args: { action: "set_field", query: "Date", text: "2026-12-15" },
          ok: false,
          error: "all strategies failed",
        },
      ],
      opts,
    );
    expect(failed.blocked).toBe(true);
  });

  test("a resolved dialog with verified closes the pendingDialog click; arming is skipped", () => {
    const heldClick = {
      name: "Computer",
      args: { action: "click", ref: "@e5" },
      ok: true,
      verified: false,
      result: "pendingDialog",
    };
    const resolved = enforceHonestSummary(
      "Deleted the item.",
      [
        navigated,
        heldClick,
        { name: "Computer", args: { action: "dialog", accept: true }, ok: true, verified: true },
      ],
      opts,
    );
    expect(resolved.blocked).toBe(false);
    const armedThenClicked = latestComputerVerdict([
      navigated,
      { name: "Computer", args: { action: "dialog", accept: true }, ok: true },
    ]);
    expect(armedThenClicked.state).toBe("verified");
  });

  test("latestComputerVerdict reports failed, unknown, and none", () => {
    expect(latestComputerVerdict([]).state).toBe("none");
    expect(
      latestComputerVerdict([
        navigated,
        { name: "Computer", args: { action: "vault_fill" }, ok: true },
      ]),
    ).toEqual({ state: "unknown", action: "vault_fill" });
    expect(
      latestComputerVerdict([
        navigated,
        { name: "Computer", args: { action: "type" }, ok: false, error: "x" },
      ]),
    ).toEqual({ state: "failed", action: "type" });
  });

  test("countBrowserActions skips steps whose result said ok:false", () => {
    expect(
      countBrowserActions([
        { name: "Computer", args: { action: "click" }, ok: true, resultOk: false },
        { name: "Computer", args: { action: "click" }, ok: true, resultOk: true },
      ]),
    ).toBe(1);
  });
});

describe("computerResultFlags", () => {
  test("records only real booleans", () => {
    expect(computerResultFlags({ action: "click" }, { ok: true, verified: undefined })).toEqual({
      resultOk: true,
    });
    expect(computerResultFlags({ action: "click" }, { ok: "yes", verified: "true" })).toEqual({});
    expect(computerResultFlags({ action: "click" }, { ok: false, verified: false })).toEqual({
      resultOk: false,
      verified: false,
    });
    expect(computerResultFlags({ action: "click" }, null)).toEqual({});
  });

  test("judges a batch by its own steps, not the root flag", () => {
    const laundered = computerResultFlags(
      { action: "batch", actions: [{ action: "click", ref: "@e3" }, { action: "wait" }] },
      {
        ok: true,
        action: "batch",
        verified: true,
        steps: [
          { ok: true, action: "click", verified: false },
          { ok: true, action: "wait", verified: true },
        ],
      },
    );
    expect(laundered.verified).toBe(false);
    const typed = computerResultFlags(
      { actions: [{ action: "type", ref: "@e2", text: "hi" }, { action: "snapshot" }] },
      {
        ok: true,
        action: "batch",
        steps: [
          { ok: true, action: "type", verified: true },
          { ok: true, action: "snapshot" },
        ],
      },
    );
    expect(typed.verified).toBe(true);
    const checked = computerResultFlags(
      {
        actions: [
          { action: "click", ref: "@e3" },
          { action: "wait", expect: "Saved" },
        ],
      },
      {
        ok: true,
        action: "batch",
        steps: [
          { ok: true, action: "click", verified: false },
          { ok: true, action: "wait", verified: true },
        ],
      },
    );
    expect(checked.verified).toBe(true);
    const askUser = computerResultFlags(
      {
        actions: [
          { action: "type", ref: "@e2", text: "x" },
          { action: "click", ref: "@e9" },
        ],
      },
      {
        ok: false,
        action: "batch",
        stoppedEarly: true,
        steps: [
          { ok: true, action: "type", verified: true },
          { ok: false, action: "click", askUser: true },
        ],
      },
    );
    expect(askUser).toEqual({ resultOk: false, verified: false });
  });
});

describe("unverified turn holds", () => {
  test("holds an unverified claim at most MAX_UNVERIFIED_TURN_HOLDS times", () => {
    const base = { unverified: true, endTurn: true, computerMode: true };
    expect(MAX_UNVERIFIED_TURN_HOLDS).toBe(2);
    expect(shouldHoldTurnForUnverified({ ...base, holds: 0 })).toBe(true);
    expect(shouldHoldTurnForUnverified({ ...base, holds: 1 })).toBe(true);
    expect(shouldHoldTurnForUnverified({ ...base, holds: 2 })).toBe(false);
    expect(shouldHoldTurnForUnverified({ ...base, endTurn: false, holds: 0 })).toBe(false);
    expect(shouldHoldTurnForUnverified({ ...base, unverified: false, holds: 0 })).toBe(false);
    expect(UNVERIFIED_TURN_NUDGE).toMatch(/expect/);
    expect(UNVERIFIED_TURN_NUDGE).toMatch(/honest report/);
  });
});
