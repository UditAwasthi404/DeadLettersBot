import { describe, expect, test } from "bun:test";
import {
  adaptOsworldResults,
  adaptWindowsAgentArenaResults,
  computeScorecard,
  diffScorecard,
  passAtK,
  scorecardMeetsBudgets,
} from "./eval-scorecard.ts";

describe("release scorecard", () => {
  test("computes pass@1, pass@k, step efficiency, P95, and cache hit rate", () => {
    expect(passAtK(3, 2, 1)).toBeCloseTo(2 / 3);
    expect(passAtK(3, 3, 3)).toBe(1);
    const card = computeScorecard(
      "windows-mini-30",
      [
        {
          taskId: "win01",
          successes: 1,
          trials: 1,
          steps: 4,
          latencyMs: [400, 800],
          cacheHits: 1,
          cacheLookups: 2,
        },
        {
          taskId: "win02",
          successes: 1,
          trials: 1,
          steps: 6,
          latencyMs: [1200],
          cacheHits: 0,
          cacheLookups: 1,
        },
      ],
      1,
    );
    expect(card.passAt1).toBe(1);
    expect(card.meanStepsPerSuccess).toBe(5);
    expect(card.p95LatencyMs).toBe(1200);
    expect(card.cacheHitRate).toBeCloseTo(1 / 3);
  });

  test("diffs a regression against a baseline JSON scorecard", () => {
    const baseline = computeScorecard(
      "release",
      [
        {
          taskId: "a",
          successes: 1,
          trials: 1,
          steps: 4,
          latencyMs: [500],
          cacheHits: 1,
          cacheLookups: 1,
        },
      ],
      1,
    );
    const current = computeScorecard(
      "release",
      [
        {
          taskId: "a",
          successes: 0,
          trials: 1,
          steps: 12,
          latencyMs: [2400],
          cacheHits: 0,
          cacheLookups: 1,
        },
      ],
      1,
    );
    const diff = diffScorecard(baseline, current);
    expect(diff.find((row) => row.metric === "passAt1")?.regressed).toBe(true);
    expect(diff.find((row) => row.metric === "p95LatencyMs")?.regressed).toBe(true);
    expect(scorecardMeetsBudgets(current).length).toBeGreaterThan(0);
  });

  test("adapts OSWorld and WindowsAgentArena result rows", () => {
    const osworld = adaptOsworldResults({
      tasks: [{ task_id: "os-1", success: true, steps: 8, latency_ms: 900 }],
    });
    const waa = adaptWindowsAgentArenaResults([{ taskId: "waa-1", reward: 1, steps: 5 }]);
    expect(osworld[0]?.taskId).toBe("os-1");
    expect(waa[0]?.successes).toBe(1);
  });
});
