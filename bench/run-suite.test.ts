import { describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeScorecard } from "../packages/box-host/src/eval-scorecard.ts";
import {
  LIVE_UNAVAILABLE,
  defaultReportPath,
  liveFailure,
  loadWindowsMiniManifest,
  runWindowsMiniSuite,
} from "./run-suite.ts";
import { SUITE_MODES, type SuiteMode, buildScorecardReport, labelScorecard } from "./scorecard.ts";
import { validateManifest } from "./windows-checks.ts";
import { evaluateLiveGate } from "./windows-observer.ts";
import { passingBundle } from "./windows-test-support.ts";

describe("windows-mini suite reports", () => {
  test("dry mode validates fixtures and claims no outcome", async () => {
    const report = await runWindowsMiniSuite({ mode: "dry" });
    expect(report.label).toBe("dry");
    expect(report.results).toEqual([]);
    expect(report.scorecard).toBeUndefined();
    expect(report.coverage.fixtures).toHaveLength(30);
    expect(report.coverage.liveOnly).toEqual([]);
  });

  test("mock mode produces a mock-labeled scorecard", async () => {
    const report = await runWindowsMiniSuite({ mode: "mock" });
    expect(report.label).toBe("mock");
    expect(report.measuresDesktopReliability).toBe(false);
    expect(report.scorecard?.label).toBe("mock");
    expect(report.scorecard?.mode).toBe("mock");
    expect(report.scorecard?.measuresDesktopReliability).toBe(false);
    expect(report.scorecard?.note).toContain("not a desktop reliability measurement");
    expect(report.scorecard?.passAt1).toBe(1);
    expect(report.scorecard?.failures).toEqual([]);
    expect(report.results.every((result) => result.mode === "mock")).toBe(true);
  });

  test("mock failures are listed from fixture checks", async () => {
    const report = await runWindowsMiniSuite({
      mode: "mock",
      driver: () => ({ claimedSuccess: true }),
    });
    expect(report.scorecard?.passAt1).toBe(0);
    expect(report.scorecard?.failures).toHaveLength(30);
    expect(report.scorecard?.failures[0]?.reasons.length).toBeGreaterThan(0);
  });

  test("replay mode is labeled replay and records its mock source", async () => {
    const report = await runWindowsMiniSuite({ mode: "replay" });
    expect(report.label).toBe("replay");
    expect(report.recordedFrom).toBe("mock");
    expect(report.scorecard?.label).toBe("replay");
    expect(report.scorecard?.measuresDesktopReliability).toBe(false);
    expect(report.scorecard?.passAt1).toBe(1);
  });

  test("each mode has its own report path and cannot overwrite another", async () => {
    expect(new Set(SUITE_MODES.map(defaultReportPath)).size).toBe(SUITE_MODES.length);
    const dir = await mkdtemp(join(tmpdir(), "dlb-suite-"));
    try {
      const outPath = join(dir, "report.json");
      await runWindowsMiniSuite({ mode: "dry", outPath });
      await runWindowsMiniSuite({ mode: "dry", outPath });
      await expect(runWindowsMiniSuite({ mode: "replay", outPath })).rejects.toThrow(
        "Refusing to overwrite",
      );
      expect(JSON.parse(await readFile(outPath, "utf8")).mode).toBe("dry");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("unknown modes are rejected", async () => {
    await expect(runWindowsMiniSuite({ mode: "other" as SuiteMode })).rejects.toThrow(
      "Unknown suite mode",
    );
  });

  test("live mode stays opt-in and fails closed", async () => {
    const previous = process.env.AGENTOS_LIVE_WINDOWS_EVAL;
    process.env.AGENTOS_LIVE_WINDOWS_EVAL = "0";
    try {
      await expect(runWindowsMiniSuite({ mode: "live" })).rejects.toThrow(
        "AGENTOS_LIVE_WINDOWS_EVAL=1",
      );
    } finally {
      if (previous === undefined) Reflect.deleteProperty(process.env, "AGENTOS_LIVE_WINDOWS_EVAL");
      else process.env.AGENTOS_LIVE_WINDOWS_EVAL = previous;
    }
    const [first] = (await loadWindowsMiniManifest()).tasks;
    if (!first) throw new Error("empty manifest");
    expect(liveFailure(first)).toMatchObject({
      mode: "live",
      passed: false,
      failures: [LIVE_UNAVAILABLE],
    });
  });
});

describe("scorecard labeling", () => {
  test("a saved mock report is re-read as mock and not compared to a release baseline", async () => {
    const { manifest: _manifest, ...report } = await runWindowsMiniSuite({ mode: "mock" });
    const saved = JSON.parse(JSON.stringify(report));
    saved.scorecard.measuresDesktopReliability = true;
    const scored = buildScorecardReport(saved);
    expect(scored.kind).toBe("suite");
    if (scored.kind !== "suite") return;
    expect(scored.label).toBe("mock");
    expect(scored.current?.label).toBe("mock");
    expect(scored.current?.measuresDesktopReliability).toBe(false);
  });

  test("a report whose mode disagrees with its scorecard is rejected", () => {
    const scorecard = labelScorecard(computeScorecard("windows-mini-30", []), "mock");
    expect(() => buildScorecardReport({ mode: "live", scorecard })).toThrow("does not match");
  });

  test("external benchmark rows keep the release comparison", () => {
    const scored = buildScorecardReport([{ task_id: "a", success: true, steps: 3 }]);
    expect(scored.kind).toBe("external");
    expect(scored.current?.passAt1).toBe(1);
  });
});

describe("observer import", () => {
  const load = async () => validateManifest(await loadWindowsMiniManifest());
  const importEvidence = (evidence: unknown, extra: Record<string, unknown> = {}) =>
    runWindowsMiniSuite({ mode: "observer", observer: { evidence, trialsPerTask: 3, ...extra } });

  test("scores imported evidence without certifying a live run", async () => {
    const bundle = passingBundle(await load(), 3, { provenance: "live" });
    const first = bundle.trials[0];
    if (!first) throw new Error("empty");
    first.facts.buffer = "wrong";
    const report = await importEvidence(bundle);
    expect(report.mode).toBe("observer");
    expect(report.provenance).toBe("unverified");
    expect(report.measuresDesktopReliability).toBe(false);
    expect(report.observed?.reliability.attempts).toBe(90);
    expect(report.observed?.reliability.firstTrialSuccesses).toBe(29);
    expect(report.observed?.reliability.firstThreeSuccesses).toBe(29);
    expect(report.observed?.windowsGate).toBeNull();
    expect(report.liveGate.status).toBe("unavailable");
    expect(report.results.find((r) => r.taskId === "win01")?.passed).toBe(false);
    expect(JSON.stringify(report.results)).not.toContain("wrong\"");
  });

  test("imports evidence from a file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dlb-observer-"));
    try {
      const evidencePath = join(dir, "evidence.json");
      await writeFile(evidencePath, JSON.stringify(passingBundle(await load())));
      const outPath = join(dir, "out.json");
      const report = await runWindowsMiniSuite({
        mode: "observer",
        outPath,
        observer: { evidencePath, trialsPerTask: 3 },
      });
      expect(report.observed?.reliability.successes).toBe(90);
      const saved = JSON.parse(await readFile(outPath, "utf8"));
      expect(buildScorecardReport(saved).kind).toBe("suite");
      expect(evaluateLiveGate(saved).status).toBe("unavailable");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("rejects wrong manifest, self-observation, duplicate reset and incomplete matrix", async () => {
    const manifest = await load();
    const other = structuredClone(manifest);
    other.description = "A different manifest";
    await expect(importEvidence(passingBundle(other))).rejects.toThrow(/manifest/i);
    await expect(
      importEvidence(passingBundle(manifest, 3, { observerId: "agent-test" })),
    ).rejects.toThrow(/self-observ/i);

    const reused = passingBundle(manifest);
    const [a, b] = reused.trials;
    if (!a || !b) throw new Error("empty");
    b.resetId = a.resetId;
    await expect(importEvidence(reused)).rejects.toThrow(/duplicate reset/i);

    const incomplete = passingBundle(manifest);
    incomplete.trials.splice(10, 1);
    await expect(importEvidence(incomplete)).rejects.toThrow(/missing trial/i);
  });

  test("rejects repeated and misbound trials", async () => {
    const manifest = await load();
    const repeated = passingBundle(manifest);
    const [a, b] = repeated.trials;
    if (!a || !b) throw new Error("empty");
    b.trial = a.trial;
    await expect(importEvidence(repeated)).rejects.toThrow(/repeated trial/i);

    const foreign = passingBundle(manifest);
    const row = foreign.trials[4];
    if (!row) throw new Error("empty");
    row.runId = "another-run";
    await expect(importEvidence(foreign)).rejects.toThrow(/misbound/i);
    await expect(
      importEvidence(passingBundle(manifest), { binding: { runId: "expected-run" } }),
    ).rejects.toThrow(/misbound/i);
  });

  test("observer evidence cannot be mixed into other modes", async () => {
    const evidence = passingBundle(await load());
    for (const mode of ["mock", "replay", "dry"] as const) {
      await expect(
        runWindowsMiniSuite({ mode, observer: { evidence, trialsPerTask: 3 } }),
      ).rejects.toThrow(/observer/i);
    }
    await expect(runWindowsMiniSuite({ mode: "observer" })).rejects.toThrow(/observer/i);
  });
});

describe("live gate separation", () => {
  test("mock, replay and unavailable live stay distinct", async () => {
    const mock = await runWindowsMiniSuite({ mode: "mock" });
    const replay = await runWindowsMiniSuite({ mode: "replay" });
    expect(mock.provenance).toBe("mock");
    expect(replay.provenance).toBe("replay");
    expect(mock.liveGate.status).toBe("unavailable");
    expect(replay.liveGate.status).toBe("unavailable");
    expect(mock.liveGate.reasons.join(" ")).not.toBe(replay.liveGate.reasons.join(" "));
    if (process.platform === "win32") {
      const previous = process.env.AGENTOS_LIVE_WINDOWS_EVAL;
      process.env.AGENTOS_LIVE_WINDOWS_EVAL = "1";
      try {
        const live = await runWindowsMiniSuite({ mode: "live" });
        expect(live.provenance).toBe("unavailable");
        expect(live.liveGate).toEqual({ status: "unavailable", reasons: [LIVE_UNAVAILABLE] });
        expect(live.results.every((r) => !r.passed)).toBe(true);
      } finally {
        if (previous === undefined)
          Reflect.deleteProperty(process.env, "AGENTOS_LIVE_WINDOWS_EVAL");
        else process.env.AGENTOS_LIVE_WINDOWS_EVAL = previous;
      }
    }
  });

  test("a mock report can never pass the live gate, even when relabeled", async () => {
    const { manifest: _m, ...mock } = await runWindowsMiniSuite({ mode: "mock" });
    expect(mock.scorecard?.passAt1).toBe(1);
    expect(evaluateLiveGate(mock).status).toBe("unavailable");
    const forged = {
      ...structuredClone(mock),
      mode: "live",
      label: "live",
      provenance: "live",
      measuresDesktopReliability: true,
      liveGate: { status: "pass", reasons: [] },
      observed: { windowsGate: { passed: true, failures: [] } },
    };
    expect(evaluateLiveGate(forged).status).toBe("unavailable");
    const bundle = passingBundle(validateManifest(_m));
    await expect(
      runWindowsMiniSuite({
        mode: "observer",
        observer: { evidence: { ...mock, ...bundle }, trialsPerTask: 3 },
      }),
    ).rejects.toThrow();
  });
});
