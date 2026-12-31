import { describe, expect, test } from "bun:test";
import {
  type MeasureDriver,
  type SampleOutcome,
  TAKEOVER_STATES,
  alternatingOrder,
  createSimulatedDriver,
  isCertifiedLiveMeasurement,
  loadMeasurement,
  median,
  nearestRank,
  replayMeasurement,
  runMeasurement,
  summarizeSamples,
} from "./pc-driver-measure.ts";

function fakeDriver(
  buildId: string,
  clock: { t: number },
  behave: (cls: string, i: number) => { ms: number; out: SampleOutcome } = () => ({
    ms: 100,
    out: { status: "verified" },
  }),
  log: string[] = [],
): MeasureDriver {
  return {
    buildId,
    provenance: "simulated",
    classes: ["local-action", "native-read"],
    async sample(cls, ctx) {
      log.push(`${buildId}:${ctx.phase}:${cls}:${ctx.index}`);
      const { ms, out } = behave(cls, ctx.index);
      clock.t += ms;
      return out;
    },
    async coldStart() {
      log.push(`${buildId}:reset`);
    },
    async interrupt(state, index) {
      return {
        id: `${buildId}-${state}-${index}`,
        suppressionMs: 20,
        released: true,
        staleInputs: 0,
      };
    },
  };
}

const small = { warmSamples: 4, coldSamples: 2, interrupts: 10, allowShortRun: true };

describe("statistics", () => {
  test("median and nearest-rank p95", () => {
    const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(nearestRank(hundred, 0.95)).toBe(95);
    expect(nearestRank([7], 0.95)).toBe(7);
    expect(nearestRank([10, 20, 30, 40], 0.5)).toBe(20);
    expect(median([1, 2, 3, 10])).toBe(2.5);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
    expect(nearestRank([], 0.95)).toBeNull();
    expect(median([0])).toBe(0);
  });

  test("failed and timed-out attempts never count as fast successes", () => {
    const s = summarizeSamples([
      { status: "verified", ms: 500, path: "uia" },
      { status: "verified", ms: 700, path: "uia" },
      { status: "failed", ms: 1, path: "uia", reason: "target-missing" },
      { status: "failed", ms: 2, path: "mouse", reason: "target-missing" },
      { status: "timeout", ms: 5000, path: "mouse" },
    ]);
    expect(s.attempts).toBe(5);
    expect(s.verified).toEqual({ count: 2, medianMs: 600, p95Ms: 700 });
    expect(s.failed.count).toBe(2);
    expect(s.failed.medianMs).toBe(1.5);
    expect(s.timeouts.count).toBe(1);
    expect(s.byPath.uia?.failureReasons).toEqual({ "target-missing": 1 });
    expect(s.byPath.mouse?.timeouts).toBe(1);
    expect(s.byPath.mouse?.verified.p95Ms).toBeNull();
  });

  test("approval time is reported separately and excluded from latency", () => {
    const s = summarizeSamples([{ status: "verified", ms: 1000, approvalMs: 600, path: "p" }]);
    expect(s.verified.medianMs).toBe(400);
    expect(s.approval.medianMs).toBe(600);
  });
});

describe("measurement procedure", () => {
  test("alternates baseline and candidate order", async () => {
    expect(alternatingOrder(0)).toEqual(["baseline", "candidate"]);
    expect(alternatingOrder(1)).toEqual(["candidate", "baseline"]);
    const clock = { t: 0 };
    const log: string[] = [];
    await runMeasurement({
      baseline: fakeDriver("a", clock, undefined, log),
      candidate: fakeDriver("b", clock, undefined, log),
      now: () => clock.t,
      ...small,
    });
    const warm = log.filter((l) => l.includes(":warm:local-action:"));
    expect(warm.map((l) => l[0]).join("")).toBe("abbaabba");
  });

  test("defaults to 100 warm samples per class, 10 cold starts and 100 interrupts", async () => {
    const clock = { t: 0 };
    const report = await runMeasurement({
      baseline: fakeDriver("a", clock),
      candidate: fakeDriver("b", clock, () => ({ ms: 50, out: { status: "verified" } })),
      now: () => clock.t,
    });
    expect(report.procedure.complete).toBe(true);
    for (const side of [report.builds.baseline, report.builds.candidate]) {
      expect(side.warm["local-action"]?.attempts).toBe(100);
      expect(side.warm["native-read"]?.attempts).toBe(100);
      expect(side.cold.attempts).toBe(10);
      expect(side.takeover.attempts).toBe(100);
      for (const state of TAKEOVER_STATES) expect(side.takeover.byState[state]?.attempts).toBe(20);
    }
    expect(report.comparison["local-action"]?.p95DeltaMs).toBe(-50);
    expect(report.provenance).toBe("simulated");
  });

  test("short runs are refused unless explicitly allowed and marked incomplete", async () => {
    const clock = { t: 0 };
    const pair = { baseline: fakeDriver("a", clock), candidate: fakeDriver("b", clock) };
    await expect(runMeasurement({ ...pair, warmSamples: 10 })).rejects.toThrow(/100/);
    const report = await runMeasurement({ ...pair, ...small, now: () => clock.t });
    expect(report.procedure.complete).toBe(false);
  });

  test("hangs become timeouts and throws become failures", async () => {
    const clock = { t: 0 };
    const bad: MeasureDriver = {
      ...fakeDriver("b", clock),
      async sample(cls) {
        if (cls === "local-action") return new Promise(() => undefined);
        throw new Error("boom");
      },
    };
    const report = await runMeasurement({
      baseline: fakeDriver("a", clock),
      candidate: bad,
      timeoutMs: 5,
      ...small,
    });
    const local = report.builds.candidate.warm["local-action"];
    expect(local?.timeouts.count).toBe(4);
    expect(local?.verified).toEqual({ count: 0, medianMs: null, p95Ms: null });
    expect(report.builds.candidate.warm["native-read"]?.failed.count).toBe(4);
    expect(report.comparison["local-action"]?.p95DeltaMs).toBeNull();
  });

  test("a success that overran the timeout is a timeout", async () => {
    const clock = { t: 0 };
    const slow = fakeDriver("b", clock, () => ({ ms: 900, out: { status: "verified" } }));
    const report = await runMeasurement({
      baseline: fakeDriver("a", clock),
      candidate: slow,
      now: () => clock.t,
      timeoutMs: 500,
      ...small,
    });
    expect(report.builds.candidate.warm["local-action"]?.timeouts.count).toBe(4);
  });

  test("unreleased controls, stale input and reused interrupts are caught", async () => {
    const clock = { t: 0 };
    const bad: MeasureDriver = {
      ...fakeDriver("b", clock),
      async interrupt(state, index) {
        return {
          id: `${index}`,
          suppressionMs: 10,
          released: state !== "dragging",
          staleInputs: state === "typing" ? 1 : 0,
        };
      },
    };
    const report = await runMeasurement({
      baseline: fakeDriver("a", clock),
      candidate: bad,
      now: () => clock.t,
      ...small,
    });
    const t = report.builds.candidate.takeover;
    expect(t.unreleased).toBe(2);
    expect(t.staleInputs).toBe(2);
    expect(t.suppression.count).toBe(6);
    const dup: MeasureDriver = {
      ...fakeDriver("c", clock),
      async interrupt() {
        return { id: "same", suppressionMs: 1, released: true, staleInputs: 0 };
      },
    };
    await expect(
      runMeasurement({ baseline: fakeDriver("a", clock), candidate: dup, ...small }),
    ).rejects.toThrow(/independent/i);
  });
});

describe("provenance", () => {
  test("mixed provenance is refused", async () => {
    const clock = { t: 0 };
    await expect(
      runMeasurement({
        baseline: fakeDriver("a", clock),
        candidate: { ...fakeDriver("b", clock), provenance: "replay" },
        ...small,
      }),
    ).rejects.toThrow(/provenance/i);
  });

  test("live measurement requires an isolation attestation", async () => {
    const clock = { t: 0 };
    await expect(
      runMeasurement({
        baseline: { ...fakeDriver("a", clock), provenance: "live" },
        candidate: { ...fakeDriver("b", clock), provenance: "live" },
        ...small,
      }),
    ).rejects.toThrow(/isolation|attestation/i);
  });

  test("replays are labeled replay and saved live claims are not trusted", async () => {
    const clock = { t: 0 };
    const report = await runMeasurement({
      baseline: fakeDriver("a", clock),
      candidate: fakeDriver("b", clock),
      now: () => clock.t,
      ...small,
    });
    const replay = replayMeasurement(JSON.parse(JSON.stringify(report)));
    expect(replay.provenance).toBe("replay");
    expect(replay.recordedFrom).toBe("simulated");
    expect(replay.builds.baseline.warm).toEqual(report.builds.baseline.warm);
    const forged = JSON.parse(
      JSON.stringify(report).replaceAll('"provenance":"simulated"', '"provenance":"live"'),
    );
    const loaded = loadMeasurement(forged);
    expect(loaded.provenance).toBe("replay");
    expect(isCertifiedLiveMeasurement(loaded)).toBe(false);
    expect(isCertifiedLiveMeasurement(report)).toBe(false);
    const mixed = JSON.parse(JSON.stringify(report));
    mixed.samples[0].provenance = "live";
    expect(() => loadMeasurement(mixed)).toThrow(/provenance/i);
  });
});

describe("simulated executor driver", () => {
  test("exercises the real executor and labels the report simulated", async () => {
    const baseline = createSimulatedDriver("sim-a", { dispatch: "pointer" });
    const candidate = createSimulatedDriver("sim-b", { dispatch: "uia" });
    const report = await runMeasurement({ baseline, candidate, ...small });
    expect(report.provenance).toBe("simulated");
    expect(baseline.stats.executorCalls).toBeGreaterThan(0);
    expect(baseline.stats.inputs).toBeGreaterThan(0);
    expect(report.builds.baseline.warm["native-read"]?.verified.count).toBe(4);
    expect(report.builds.baseline.warm["local-action"]?.verified.count).toBe(4);
    expect(report.builds.candidate.takeover.byState.idle?.suppressed).toBe(2);
    for (const state of TAKEOVER_STATES) {
      expect(
        report.builds.candidate.takeover.byState[state]?.failureReasons["state-not-reached"],
      ).toBeUndefined();
    }
    expect(report.environment?.resolution).toBe("1280x720");
  });

  test("an effect the fake desktop did not observe is a failure", async () => {
    const driver = createSimulatedDriver("sim-x", { dispatch: "pointer", dropInput: true });
    const out = await driver.sample("local-action", {
      phase: "warm",
      index: 0,
      signal: new AbortController().signal,
    });
    expect(out.status).toBe("failed");
  });
});
