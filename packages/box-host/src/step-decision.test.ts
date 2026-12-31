import { describe, expect, test } from "bun:test";
import {
  canReplayBrowserCall,
  chooseHostRoute,
  createHostTurnBudget,
  isRecognizedHostLaunch,
  recognizeHostLaunch,
  decideStep,
  desktopWaits,
  hostProposalConflict,
} from "./step-decision.ts";
import { HostWriteLedger, verifiedActionResult } from "./decision-shadow.ts";
import { hostFinishGuard } from "./host-finish.ts";

const ready = {
  protectedHost: true,
  resumed: false,
  redirected: false,
  needsInspection: false,
  sensitive: false,
  inspectionAttempts: 0,
  recovering: false,
  verifierHeld: false,
  pinned: false,
};

describe("step routing", () => {
  test("slow optional models have bounded PC budgets without changing other destinations", () => {
    const pc = desktopWaits(true, {});
    expect(pc.intent).toBe(4000);
    expect(pc.action).toBe(5000);
    expect(pc.verify).toBe(18000);
    expect(desktopWaits(false, {})).toMatchObject({ intent: 25000, verify: 45000 });
    expect(desktopWaits(true, {}, { providerId: "xai", model: "grok-4.7" })).toMatchObject({
      action: 25000,
      verify: 45000,
    });
    const slowBudget = createHostTurnBudget({
      turnMs: 100_000,
      pcOnly: true,
      env: {},
      pin: { providerId: "xai", model: "grok-4.7" },
    });
    // PC-only provider time is half the decision phase, capped at 25s for this pin.
    const slowDecision = slowBudget.beginAttempt("decision");
    expect(slowDecision?.timeoutMs).toBe(30_000);
    expect(slowDecision?.providerTimeoutMs).toBe(15_000);
    const pinnedDecision = createHostTurnBudget({
      turnMs: 100_000,
      pcOnly: true,
      env: {},
      pin: { providerId: "xai", model: "grok-4.7" },
      overrides: { decision: 45_000 },
    }).beginAttempt("decision");
    expect(pinnedDecision?.timeoutMs).toBe(45_000);
    expect(pinnedDecision?.providerTimeoutMs).toBe(22_500);
    expect(createHostTurnBudget({ turnMs: 100_000, pcOnly: true, env: {} }).beginAttempt("decision")?.providerTimeoutMs).toBe(12_000);
    expect(desktopWaits(true, {}, { providerId: "xai", model: "grok-4.3" })).toMatchObject({
      action: 5000,
      verify: 18000,
    });
    expect(
      desktopWaits(true, { AGENTOS_FAST_HOST_TIMEOUT_MS: "7000" }, { providerId: "xai", model: "grok-4.7" }),
    ).toMatchObject({ action: 7000, verify: 45000 });
    expect(
      desktopWaits(true, {
        AGENTOS_INTENT_TIMEOUT_MS: "9000",
        AGENTOS_FAST_HOST_TIMEOUT_MS: "7000",
        AGENTOS_VERIFY_TIMEOUT_MS: "26000",
      }),
    ).toMatchObject({ intent: 9000, action: 7000, verify: 26000 });
    expect(
      desktopWaits(true, {
        AGENTOS_INTENT_TIMEOUT_MS: "invalid",
        AGENTOS_FAST_HOST_TIMEOUT_MS: "0",
        AGENTOS_VERIFY_TIMEOUT_MS: "-1",
      }),
    ).toEqual(pc);
  });

  test("a fast path is available only for a routine step", () => {
    expect(decideStep(ready).kind).toBe("normal");
    for (const state of [{ recovering: true }, { verifierHeld: true }, { pinned: true }]) {
      expect(decideStep({ ...ready, ...state }).kind).toBe("replan");
    }
    for (const state of [
      { resumed: true },
      { redirected: true },
      { sensitive: true },
      { needsInitialView: true },
    ]) {
      expect(decideStep({ ...ready, ...state, recovering: true }).kind).toBe("inspect");
    }
    expect(decideStep({ ...ready, redirected: true, protectedHost: false }).kind).toBe("replan");
  });

  test("a lost write requires a new, readable view of the same destination", () => {
    const ledger = new HostWriteLedger();
    ledger.observe({ action: "type", text: "draft" }, { lostAck: true }, false, {
      frontWindow: "Report",
      observationId: "before",
    });
    const state = { ...ready, needsInspection: ledger.needsInspection };
    expect(decideStep(state).kind).toBe("inspect");
    const inspect = { action: "screenshot" };
    const capture = {
      ok: true,
      frontWindow: "Report",
      screenText: "draft",
      observationId: "after",
    };
    for (const wrong of [
      { ...capture, frontWindow: "Other" },
      { ...capture, observationId: "before" },
      { ...capture, skipScreenshot: true },
      { ...capture, screenText: "" },
    ]) {
      ledger.observe(inspect, wrong);
      expect(ledger.needsInspection).toBe(true);
    }
    expect(decideStep({ ...state, inspectionAttempts: 2 }).kind).toBe("partial");
    ledger.observe(inspect, capture);
    expect(ledger.needsInspection).toBe(false);
  });

  test("no speculative mutation can follow a screen change in the same proposal", () => {
    const click = { action: "click", mark: 4 };
    const read = { action: "screenshot" };
    expect(hostProposalConflict(click, 1)).toBeTruthy();
    expect(hostProposalConflict(read, 1)).toBeNull();
    expect(hostProposalConflict({ actions: [click, read] }, 0)).toBeTruthy();
    expect(hostProposalConflict({ actions: [read, { action: "elements" }] }, 0)).toBeNull();
    expect(hostProposalConflict({ actions: [read, click] }, 0)).toBeTruthy();
    expect(
      hostProposalConflict(
        {
          actions: [
            { action: "type", submit: true },
            { action: "key", key: "enter" },
          ],
        },
        0,
      ),
    ).toBeTruthy();
  });

  test("reconnecting the browser only replays read operations", () => {
    expect(canReplayBrowserCall({ name: "BrowserScreenshot", args: {} })).toBe(true);
    expect(canReplayBrowserCall({ name: "BrowserClick", args: {} })).toBe(false);
    expect(canReplayBrowserCall({ name: "Computer", args: { action: "snapshot" } })).toBe(true);
    for (const args of [
      { action: "type" },
      { action: "click" },
      { action: "screenshot", actions: [{ action: "click" }] },
    ]) {
      expect(canReplayBrowserCall({ name: "Computer", args })).toBe(false);
    }
  });

  test("unchanged evidence does not prove an effect", () => {
    for (const afterEvidence of [null, "old"]) {
      const result = verifiedActionResult({
        actionId: "act",
        inputIssued: true,
        verified: true,
        beforeEvidence: "old",
        afterEvidence,
        startedAt: 20,
        endedAt: 32,
      });
      expect(result?.observedEffect.status).toBe("unknown");
      expect(result?.timing.durationMs).toBe(12);
    }
  });

  test("one visible page cannot establish absence across a document", () => {
    const request = {
      userPrompt: "Read the comments",
      proposedReply: "There are no comments.",
      toolLog: [{ name: "HostComputer", args: { action: "scroll" }, ok: true, verified: true }],
      screenText: "A long page. ".repeat(12),
    };
    expect(hostFinishGuard({ ...request, coverage: "partially_read" })?.done).toBe(false);
    expect(hostFinishGuard({ ...request, coverage: "end_reached" })).toBeNull();
    expect(
      hostFinishGuard({
        ...request,
        coverage: "visible",
        proposedReply: "No comments are visible on screen.",
      }),
    ).toBeNull();
    expect(hostFinishGuard({ ...request, fresh: false })?.done).toBe(false);
  });
});

class FakeClock {
  time = 500;
  private timers: { at: number; run: () => void }[] = [];
  now = () => this.time;
  setTimer = (run: () => void, ms: number) => {
    const timer = { at: this.time + ms, run };
    this.timers.push(timer);
    return timer;
  };
  clearTimer = (handle: unknown) => {
    this.timers = this.timers.filter((timer) => timer !== handle);
  };
  get pending() {
    return this.timers.length;
  }
  advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const next = [...this.timers].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) break;
      this.clearTimer(next);
      this.time = next.at;
      next.run();
    }
    this.time = end;
  }
}

describe("host turn budget", () => {
  const make = (extra: Partial<Parameters<typeof createHostTurnBudget>[0]> = {}) => {
    const clock = new FakeClock();
    const budget = createHostTurnBudget({
      turnMs: 100_000,
      pcOnly: true,
      env: {},
      clock,
      ...extra,
    });
    return { clock, budget };
  };
  const spend = (
    { clock, budget }: ReturnType<typeof make>,
    phase: "intent" | "action" | "verify" | "decision",
    ms: number,
  ) => {
    const attempt = budget.beginAttempt(phase);
    if (!attempt) throw new Error("no budget");
    clock.advance(ms);
    attempt.end();
    return attempt;
  };

  test("attempts share their phase budget", () => {
    const t = make();
    expect(t.budget.remainingPhaseMs("intent")).toBe(4_000);
    expect(t.budget.remainingPhaseMs("action")).toBe(5_000);
    expect(t.budget.remainingPhaseMs("verify")).toBe(18_000);
    expect(t.budget.remainingPhaseMs("decision")).toBe(30_000);
    spend(t, "action", 3_000);
    expect(t.budget.beginAttempt("action")?.timeoutMs).toBe(2_000);
    t.clock.advance(2_000);
    expect(t.budget.beginAttempt("action")).toBeNull();
    t.budget.beginStep();
    expect(t.budget.remainingPhaseMs("action")).toBe(5_000);
    spend(t, "intent", 4_000);
    t.budget.beginStep();
    expect(t.budget.beginAttempt("intent")).toBeNull();
  });

  test("a text probe and full verification share one 18s allowance", () => {
    const t = make();
    const probe = t.budget.beginTextProbe({ purpose: "visible_text" });
    expect(probe?.timeoutMs).toBe(4_000);
    t.clock.advance(4_000);
    expect(probe?.signal.aborted).toBe(true);
    probe?.end();
    expect(t.budget.remainingPhaseMs("verify")).toBe(14_000);
    spend(t, "verify", 10_000);
    t.budget.beginStep();
    expect(t.budget.remainingPhaseMs("verify")).toBe(4_000);
  });

  test("visual evidence skips the text probe and keeps the allowance", () => {
    const { budget } = make();
    expect(budget.beginTextProbe({ purpose: "visual" })).toBeNull();
    expect(budget.beginTextProbe({ purpose: "effect_check", required: ["pixels"] })).toBeNull();
    expect(budget.remainingPhaseMs("verify")).toBe(18_000);
  });

  test("explicit overrides win", () => {
    const env = { AGENTOS_VERIFY_TIMEOUT_MS: "40000", AGENTOS_FAST_HOST_TIMEOUT_MS: "7000" };
    const { budget } = make({ env, overrides: { action: 9_000, intent: -5 } });
    expect(budget.remainingPhaseMs("verify")).toBe(40_000);
    expect(budget.remainingPhaseMs("action")).toBe(9_000);
    expect(budget.remainingPhaseMs("intent")).toBe(4_000);
  });

  test("remaining turn time caps every phase", () => {
    const { clock, budget } = make({ turnMs: 10_000, elapsedMs: 4_000 });
    expect(budget.remainingTurnMs()).toBe(6_000);
    const attempt = budget.beginAttempt("verify");
    expect(attempt?.timeoutMs).toBe(6_000);
    expect(attempt?.providerTimeoutMs).toBeLessThanOrEqual(6_000);
    clock.advance(6_000);
    expect(budget.expired()).toBe(true);
    expect(budget.beginAttempt("intent")).toBeNull();
  });

  test("other destinations keep per-attempt limits", () => {
    const t = make({ pcOnly: false });
    spend(t, "verify", 4_000);
    expect(t.budget.remainingPhaseMs("verify")).toBe(45_000);
  });

  test("approval and human waits are reported separately and spare phase budgets", async () => {
    const { clock, budget } = make();
    const attempt = budget.beginAttempt("action");
    clock.advance(1_000);
    const done = budget.beginWait("approval");
    clock.advance(20_000);
    expect(attempt?.expired()).toBe(false);
    done();
    done();
    await budget.duringWait("human", async () => clock.advance(3_000));
    clock.advance(500);
    expect(attempt?.end()).toBe(1_500);
    expect(budget.report()).toMatchObject({
      wallMs: 24_500,
      activeMs: 1_500,
      approvalWaitMs: 20_000,
      humanWaitMs: 3_000,
      phases: { action: 1_500 },
    });
    expect(clock.pending).toBe(0);
  });

  test("run is bounded and drops late results", async () => {
    const { clock, budget } = make();
    const inputs: string[] = [];
    let release: (value: string) => void = () => {};
    let signal: AbortSignal | undefined;
    const pending = budget
      .run("action", (attempt) => {
        signal = attempt.signal;
        return new Promise<string>((resolve) => {
          release = resolve;
        });
      })
      .then((outcome) => {
        if (outcome.status === "ok") inputs.push(outcome.value);
        return outcome;
      });
    clock.advance(5_000);
    expect(await pending).toMatchObject({ status: "timeout", elapsedMs: 5_000 });
    expect(signal?.aborted).toBe(true);
    release("click");
    await Promise.resolve();
    expect(inputs).toEqual([]);
    let started = false;
    const skipped = await budget.run("action", async () => {
      started = true;
    });
    expect(skipped.status).toBe("exhausted");
    expect(started).toBe(false);
  });

  test("run separates success, failure and cancellation", async () => {
    const { clock, budget } = make();
    expect(
      await budget.run("intent", async () => {
        clock.advance(250);
        return "brief";
      }),
    ).toEqual({ status: "ok", value: "brief", elapsedMs: 250 });
    const boom = new Error("boom");
    expect(
      await budget.run("intent", async () => {
        throw boom;
      }),
    ).toMatchObject({ status: "failed", error: boom });
    const caller = new AbortController();
    const pending = budget.run("intent", () => new Promise(() => {}), { signal: caller.signal });
    caller.abort();
    expect((await pending).status).toBe("cancelled");
    expect(clock.pending).toBe(0);
  });
});

describe("host routing policy", () => {
  const paths = [
    { id: "local", vision: false, optional: true },
    { id: "fast", vision: false, optional: true },
    { id: "full", vision: true },
  ];

  test("an exact target needs no model", () => {
    expect(chooseHostRoute({ exactTarget: { mark: 3 }, paths })).toEqual({
      kind: "exact",
      target: { mark: 3 },
    });
  });

  test("at most one model path is used", () => {
    expect(chooseHostRoute({ paths })).toMatchObject({ kind: "model", path: { id: "local" } });
    expect(chooseHostRoute({ paths, tried: ["local"] })).toMatchObject({
      kind: "stop",
      reason: "model_path_used",
    });
  });

  test("missing pixels skip text-only paths", () => {
    expect(chooseHostRoute({ paths, blocker: "missing_pixels" })).toMatchObject({
      kind: "model",
      path: { id: "full" },
    });
    expect(chooseHostRoute({ paths: paths.slice(0, 2), blocker: "missing_pixels" })).toMatchObject({
      kind: "stop",
      reason: "no_suited_path",
    });
  });

  test("ambiguity inspects once and then asks", () => {
    const input = { paths, blocker: "ambiguous" as const, exactTarget: "Save" };
    expect(chooseHostRoute(input)).toMatchObject({ kind: "inspect", reason: "ambiguous" });
    expect(chooseHostRoute({ ...input, inspections: 1 })).toMatchObject({
      kind: "ask",
      reason: "ambiguous",
    });
    expect(chooseHostRoute({ ...input, canInspect: false }).kind).toBe("ask");
  });

  test("a truncated scope never trusts an exact target", () => {
    const input = { paths, blocker: "truncated" as const, exactTarget: "Save" };
    expect(chooseHostRoute(input)).toMatchObject({ kind: "model", path: { id: "full" } });
    expect(chooseHostRoute({ ...input, paths: paths.slice(0, 2) })).toMatchObject({
      kind: "stop",
      reason: "no_suited_path",
    });
  });

  test("safety decisions and budgets come first", () => {
    const inspect = decideStep({ ...ready, needsInspection: true });
    expect(chooseHostRoute({ paths, exactTarget: "x", decision: inspect })).toMatchObject({
      kind: "inspect",
      reason: "unconfirmed_input",
    });
    const partial = decideStep({ ...ready, needsInspection: true, inspectionAttempts: 2 });
    expect(chooseHostRoute({ paths, decision: partial }).kind).toBe("stop");
    const replan = decideStep({ ...ready, verifierHeld: true });
    expect(chooseHostRoute({ paths, exactTarget: "x", decision: replan })).toMatchObject({
      kind: "model",
      path: { id: "full" },
    });
    expect(chooseHostRoute({ paths, optionalRemainingMs: 0 })).toMatchObject({
      path: { id: "full" },
    });
    expect(chooseHostRoute({ paths, remainingMs: 0 })).toMatchObject({
      kind: "stop",
      reason: "budget",
    });
  });
});

describe("recognized launch", () => {
  test.each([
    ["open notepad", "Notepad"],
    ["Open Notepad.", "Notepad"],
    ["On this PC, please launch the Calculator app", "Calculator"],
    ["can you start up Microsoft Edge for me?", "Microsoft Edge"],
    ["Open Notepad and type DeadLettersBot mini task 01.", "Notepad"],
    ["Open File Explorer to Documents and create a folder", "File Explorer"],
    ["Open Settings > Bluetooth & devices", "Settings"],
    ["open notepad on this PC", "Notepad"],
    ["launch vscode", "Visual Studio Code"],
  ])("%s launches %s", (prompt, app) => {
    expect(recognizeHostLaunch(prompt)).toEqual({ kind: "app", app });
  });

  test("an anchored URL is a launch", () => {
    expect(recognizeHostLaunch("open https://example.com/a.")).toEqual({
      kind: "url",
      url: "https://example.com/a",
    });
  });

  test.each([
    "Click the Open button",
    "click Start",
    "press the launch key in notepad",
    "start recording",
    "open the menu",
    "open settings menu",
    "Open the Settings button",
    "open settings in Chrome",
    "open the file menu",
    "In Edge, open a new tab",
    "In Chrome, open Notepad",
    "don't open notepad",
    "is notepad open?",
    "open",
    "open frobnicator",
    "open word count",
    "start a timer",
    "scroll down then open notepad",
  ])("%s needs an observation", (prompt) => {
    expect(recognizeHostLaunch(prompt)).toBeNull();
    expect(isRecognizedHostLaunch(prompt)).toBe(false);
  });
});
