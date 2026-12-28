import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunTrace, appendRunLog, summarizeStageLatency } from "./run-trace.ts";

describe("RunTrace", () => {
  test("records first token once, model calls, cold browser boot, and tool time", () => {
    const trace = new RunTrace("run-1", "what is the score", 1_000);
    trace.noteInference();
    trace.noteToken(1_180);
    trace.noteToken(1_400);
    trace.noteBrowserEnsure({ cold: false, ms: 0 });
    trace.noteBrowserEnsure({ cold: true, ms: 4_200.4 });
    trace.noteBrowserEnsure({ cold: true, ms: 80 });
    trace.noteTool("Computer", 910.2);
    trace.noteInference();
    const snap = trace.snapshot(6_500);
    expect(snap.timeToFirstTokenMs).toBe(180);
    expect(snap.modelCallCount).toBe(2);
    expect(snap.browserColdStartMs).toBe(4200);
    expect(snap.steps).toEqual([{ tool: "Computer", durationMs: 910, browserEnsureMs: 4280 }]);
    expect(snap.totalMs).toBe(5_500);
  });

  test("records per-stage host timings and reports median and P95", () => {
    const trace = new RunTrace("run-stages", "click save", 1_000);
    trace.noteTool("HostComputer", 40, {
      capture_ms: 0,
      uia_ms: 12,
      ttft_ms: 0,
      exec_ms: 18,
      grounding_tier: 3,
      cache_hit: true,
      grounding: "cache",
    });
    trace.noteTool("HostComputer", 90, {
      capture_ms: 30,
      uia_ms: 20,
      ttft_ms: 40,
      exec_ms: 22,
      grounding_tier: 3,
      cache_hit: false,
      grounding: "uia",
    });
    trace.noteTool("HostComputer", 120, {
      capture_ms: 50,
      uia_ms: 25,
      ttft_ms: 55,
      exec_ms: 28,
      grounding_tier: 4,
      cache_hit: false,
      grounding: "ocr",
    });
    const snap = trace.snapshot(2_000);
    expect(snap.steps[0]?.cache_hit).toBe(true);
    expect(snap.steps[0]?.grounding_tier).toBe(3);
    expect(snap.stages?.uia_ms.median).toBe(20);
    expect(snap.stages?.capture_ms.p95).toBe(50);
    expect(summarizeStageLatency(snap.steps).exec_ms.count).toBe(3);
  });

  test("records pre-flight inference decisions for the turn", () => {
    const trace = new RunTrace("run-2", "open settings", 1_000);
    trace.noteInferenceDecision({
      selectedProviderId: "nvidia",
      answeredBy: "nvidia",
      estimatedTokens: 11_698,
      rankedProviderIds: ["nvidia"],
      skipped: [
        {
          providerId: "groq",
          code: "token_cap",
          detail: "groq cap 8000 is below estimated 11698 tokens",
        },
      ],
    });
    expect(trace.recordedInferenceDecisions()).toEqual([
      {
        selectedProviderId: "nvidia",
        answeredBy: "nvidia",
        estimatedTokens: 11_698,
        rankedProviderIds: ["nvidia"],
        skipped: [
          {
            providerId: "groq",
            code: "token_cap",
            detail: "groq cap 8000 is below estimated 11698 tokens",
          },
        ],
      },
    ]);
  });
});

describe("appendRunLog", () => {
  const previous = process.env.AGENTOS_RUNS_LOG;
  let dir = "";

  afterEach(async () => {
    process.env.AGENTOS_RUNS_LOG = previous ?? "";
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  test("writes one JSON line when AGENTOS_RUNS_LOG is set", async () => {
    dir = await mkdtemp(join(tmpdir(), "agentos-runs-"));
    const file = join(dir, "runs.jsonl");
    process.env.AGENTOS_RUNS_LOG = file;
    await appendRunLog({ runId: "run-1", totalMs: 12 });
    const text = await readFile(file, "utf8");
    expect(text).toBe('{"runId":"run-1","totalMs":12}\n');
  });

  test("does nothing when the log path is unset", async () => {
    process.env.AGENTOS_RUNS_LOG = "";
    await appendRunLog({ runId: "run-1" });
  });
});
