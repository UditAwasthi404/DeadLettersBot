import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  type P0Mode,
  P0_CASES,
  buildP0Baseline,
  loadP0Fixtures,
  runP0Case,
  runP0Repro,
} from "./p0-repro.ts";

describe("P0 reproduction modes", () => {
  test("dry mode validates fixtures and claims no outcome", async () => {
    const report = await runP0Repro("dry");
    expect(report.mode).toBe("dry");
    expect(report.fixtures).toEqual([...P0_CASES]);
    expect(report.cases).toEqual([]);
  });

  test("replay mode re-scores recorded mock observations", async () => {
    const report = await runP0Repro("replay");
    expect(report.mode).toBe("replay");
    expect(report.cases.map((item) => item.id)).toEqual([...P0_CASES]);
    expect(report.cases.every((item) => item.outcome !== "error")).toBe(true);
  });

  test("live mode is opt-in and never reports a pass", async () => {
    await expect(runP0Repro("live", {}, "win32")).rejects.toThrow("AGENTOS_LIVE_WINDOWS_EVAL=1");
    await expect(runP0Repro("live", { AGENTOS_LIVE_WINDOWS_EVAL: "1" }, "linux")).rejects.toThrow(
      "win32",
    );
    const report = await runP0Repro("live", { AGENTOS_LIVE_WINDOWS_EVAL: "1" }, "win32");
    expect(report.mode).toBe("live");
    expect(report.cases.every((item) => item.outcome === "error")).toBe(true);
  });

  test("unknown modes are rejected", async () => {
    await expect(runP0Repro("other" as P0Mode)).rejects.toThrow("Unknown P0 mode");
  });

  test("the Windows mini-suite live placeholder still fails closed", () => {
    const suite = readFileSync(new URL("./run-suite.ts", import.meta.url), "utf8");
    const live = suite.slice(
      suite.indexOf("async function liveTask"),
      suite.indexOf("export async function runWindowsMiniSuite"),
    );
    expect(live).toContain('process.env.AGENTOS_LIVE_WINDOWS_EVAL !== "1"');
    expect(live).toContain("successes: 0");
  });

  test("the baseline keeps each mode in its own report", async () => {
    const baseline = await buildP0Baseline();
    expect(Object.keys(baseline.reports)).toEqual(["dry", "mock", "replay", "live"]);
    for (const [mode, report] of Object.entries(baseline.reports)) expect(report.mode).toBe(mode);
    expect(baseline.reports.live.status).toBe("not_run");
    expect(baseline.reports.live.cases).toEqual([]);
    for (const item of baseline.reports.mock.cases) {
      expect(item.outcome).not.toBe("error");
      expect(item.steps.length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(item.startedAt))).toBe(false);
      expect(item.durationMs).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("P0 desired behavior", () => {
  const fixtures = loadP0Fixtures();
  for (const id of P0_CASES) {
    test(`${id}: ${fixtures[id].title}`, async () => {
      const result = await runP0Case(id, fixtures);
      expect(result.error).toBeUndefined();
      const failed = result.steps
        .filter((step) => step.outcome === "fail")
        .map(({ name, expected, observed }) => ({ name, expected, observed }));
      expect(failed).toEqual([]);
    });
  }
});
