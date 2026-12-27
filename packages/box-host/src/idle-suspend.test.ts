import { describe, expect, test } from "bun:test";
import { runLiveGuiBenchmarkSuite } from "./eval-benchmark.ts";
import { idleSuspendPlan } from "./worker.ts";

describe("idle suspend plan", () => {
  test("pauses first and stops only after the longer deep-idle timeout", () => {
    const plan = idleSuspendPlan({ idleTimeoutMs: 600_000, deepIdleTimeoutMs: 1_800_000 });
    expect(plan.pauseAfterMs).toBe(600_000);
    expect(plan.stopAfterMs).toBe(1_800_000);
  });
});

describe("live GUI eval opt-in", () => {
  test("refuses to run unless AGENTOS_LIVE_GUI_EVAL or --live-gui-eval is set", async () => {
    const previous = process.env.AGENTOS_LIVE_GUI_EVAL;
    process.env.AGENTOS_LIVE_GUI_EVAL = "0";
    try {
      await expect(
        runLiveGuiBenchmarkSuite({
          observe: async () => "Example Domain",
        }),
      ).rejects.toThrow("opt-in");
    } finally {
      if (previous === undefined) process.env.AGENTOS_LIVE_GUI_EVAL = undefined;
      else process.env.AGENTOS_LIVE_GUI_EVAL = previous;
    }
  });
});
