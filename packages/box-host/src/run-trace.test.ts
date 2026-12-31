import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunTrace, appendRunLog, releaseTimings, summarizeStageLatency } from "./run-trace.ts";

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

  test("records session IDs, shadow decisions, and verified effects", () => {
    const trace = new RunTrace("run-3", "find INV-085", 1_000);
    trace.noteInferenceDecision({
      selectedProviderId: "xai",
      answeredBy: "xai",
      estimatedTokens: 900,
      rankedProviderIds: ["xai"],
      skipped: [],
      selectedSessionId: "xai:grok-4.3@main",
      rankedSessionIds: ["xai:grok-4.3@main"],
      answeredSessionId: "xai:grok-4.3@main",
      attemptedSessionIds: ["xai:grok-4.3@main"],
    });
    trace.noteDecisionApi({
      shadowDecision: {
        version: 2,
        decisionId: "dec-1",
        stepId: "run-3:1",
        revision: 2,
        operation: { kind: "act", action: "click", args: { mark: 7 } },
        target: { observationId: "run-3:1:1:abcd", kind: "mark", ref: "7" },
        observationId: "run-3:1:1:abcd",
        reasonCode: "shadow_proposal",
        expectedResult: "verify click",
        deadline: 1_700_000_000_000,
        recovery: "reread",
      },
      result: {
        version: 2,
        actionId: "act-1",
        inputIssued: true,
        observedEffect: { status: "verified", detail: "intended effect observed" },
        beforeEvidence: "obs-1",
        afterEvidence: "obs-2",
        failureClass: "none",
        timing: { startedAt: 10, endedAt: 40, durationMs: 30 },
        controlOwner: "bot",
      },
    });
    expect(trace.recordedInferenceDecisions()[0]?.answeredSessionId).toBe("xai:grok-4.3@main");
    expect(trace.recordedDecisionApi()[0]?.shadowDecision?.reasonCode).toBe("shadow_proposal");
    expect(trace.recordedDecisionApi()[0]?.result?.observedEffect.status).toBe("verified");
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

describe("RunTrace v2 timing", () => {
  const desktop = {
    version: 2 as const,
    totalMs: 300,
    stages: { grab: 20, uia: 140, ocr: 180 },
    mechanism: "cdp" as const,
    attempts: [
      { mechanism: "uia" as const, outcome: "unsupported" as const },
      { mechanism: "cdp" as const, outcome: "issued" as const },
    ],
    cache: "perception" as const,
    bytes: 1024,
    reason: "ok_path",
  };

  test("overlapped desktop spans stay diagnostic and cost the wall time", () => {
    const trace = new RunTrace("run-v2", "p");
    trace.noteTool("HostComputer", 300, {
      timingVersion: 2,
      wallMs: 300,
      roundTripMs: 300,
      desktopMs: 300,
      outcome: "ok",
      desktop,
    });
    const snap = trace.snapshot();
    const step = snap.steps[0];
    expect(snap.timingVersion).toBe(2);
    expect(step?.timingVersion).toBe(2);
    expect(step?.timingSource).toBe("measured");
    expect(step?.seq).toBe(1);
    expect(step?.durationMs).toBe(300);
    expect(step?.wallMs).toBe(300);
    expect(step?.desktop).toEqual(desktop);
    expect(snap.stages?.timingVersion).toBe(2);
    expect(snap.stages?.wall_ms).toEqual({ median: 300, p95: 300, count: 1 });
    expect(snap.stages?.desktop?.uia?.median).toBe(140);
    expect(snap.stages?.desktop?.ocr?.median).toBe(180);
  });

  test("missing samples are unknown and a measured zero counts", () => {
    const trace = new RunTrace("run-v2", "p");
    trace.noteTool("HostComputer", 10, { timingVersion: 2, roundTripMs: 0, ttft_ms: 0 });
    trace.noteTool("HostComputer", 20, {
      timingVersion: 2,
      roundTripMs: Number.NaN,
      desktopMs: -5,
    });
    const snap = trace.snapshot();
    expect(snap.steps[1]?.seq).toBe(2);
    expect(snap.steps[1] && "roundTripMs" in snap.steps[1]).toBe(false);
    expect(snap.steps[1] && "desktopMs" in snap.steps[1]).toBe(false);
    expect(snap.stages?.round_trip_ms).toEqual({ median: 0, p95: 0, count: 1 });
    expect(snap.stages?.desktop_ms).toEqual({ median: null, p95: null, count: 0 });
    expect(snap.stages?.ttft_ms.count).toBe(1);
  });

  test("legacy records keep their shape and are excluded from release measurements", () => {
    const trace = new RunTrace("run-mixed", "p", 0);
    trace.noteTool("HostComputer", 50, { exec_ms: 50, capture_ms: 20 });
    const legacy = trace.snapshot(100);
    expect(legacy.timingVersion).toBeUndefined();
    expect(Object.keys(legacy.stages ?? {}).sort()).toEqual([
      "capture_ms",
      "exec_ms",
      "ttft_ms",
      "uia_ms",
    ]);
    expect(releaseTimings(legacy.steps).steps).toEqual([]);

    const summary = summarizeStageLatency([
      ...legacy.steps,
      { tool: "HostComputer", durationMs: 70, browserEnsureMs: null, timingVersion: 2, wallMs: 70, exec_ms: 70 },
      {
        tool: "HostComputer",
        durationMs: 999,
        browserEnsureMs: null,
        timingVersion: 2,
        timingSource: "synthetic",
        wallMs: 999,
      },
    ]);
    expect(summary.wall_ms).toEqual({ median: 70, p95: 70, count: 1 });
    expect(summary.exec_ms).toEqual({ median: 70, p95: 70, count: 1 });
    expect(summary.excluded).toEqual({ legacy: 1, synthetic: 1 });
  });

  test("turn spans are summarized per stage with outcomes", () => {
    const summary = summarizeStageLatency(
      [],
      [
        { seq: 1, stage: "fast", startMs: 0, durationMs: 5000, outcome: "timeout",
          model: { streaming: true, inferenceMs: 5000 } },
        { seq: 2, stage: "planning", startMs: 5000, durationMs: 900, outcome: "ok",
          model: { streaming: true, inferenceMs: 900, ttftMs: 200, firstUsableMs: 600 } },
      ],
    );
    expect(summary.turn?.fast?.median).toBe(5000);
    expect(summary.turn?.planning?.median).toBe(900);
    expect(summary.turn?.approval).toBeUndefined();
    expect(summary.inference_ms?.count).toBe(2);
    expect(summary.first_usable_ms).toEqual({ median: 600, p95: 600, count: 1 });
    expect(summary.outcomes).toEqual({ timeout: 1, ok: 1 });
  });

  test("content, handles and unknown fields never enter v2 timings", () => {
    const trace = new RunTrace("run-v2", "p");
    trace.noteTool("HostComputer", 10, {
      timingVersion: 2,
      reason: "Could not find Alice's invoice",
      action: "click the red button",
      screenText: "OCR CONTENT",
      hwnd: 0x1a2b3c,
      desktop: { ...desktop, reason: "0x1a2b3c", value: "FIELD" },
      models: [
        {
          stage: "local",
          outcome: "ok",
          streaming: false,
          inferenceMs: 40,
          ttftMs: 10,
          firstUsableMs: 10,
          model: "sk-abcdefghijklmnopqrstuvwx",
          sessionId: "132456",
        },
      ],
    } as never);
    const step = trace.snapshot().steps[0];
    const text = JSON.stringify(step);
    for (const leak of ["Alice", "red button", "OCR CONTENT", "FIELD", "0x1a2b3c", "sk-abc", "132456", "hwnd"]) {
      expect(text).not.toContain(leak);
    }
    expect(step?.models?.[0]?.inferenceMs).toBe(40);
    expect(step?.models?.[0]?.ttftMs).toBeUndefined();
    expect(step?.models?.[0]?.firstUsableMs).toBeUndefined();
  });
});

describe("appendRunLog bounds and privacy", () => {
  const previous = process.env.AGENTOS_RUNS_LOG;
  let dir = "";
  afterEach(async () => {
    process.env.AGENTOS_RUNS_LOG = previous ?? "";
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  test("an oversize record keeps a bounded summary and a dropped-detail count", async () => {
    dir = await mkdtemp(join(tmpdir(), "agentos-runs-"));
    const file = join(dir, "runs.jsonl");
    process.env.AGENTOS_RUNS_LOG = file;
    const trace = new RunTrace("run-big", "p");
    for (let i = 0; i < 600; i += 1) {
      trace.noteTool("HostComputer", 100, { timingVersion: 2, roundTripMs: 90, outcome: "ok" });
    }
    await appendRunLog({ runId: "run-big", status: "settled", ...trace.snapshot() });
    const text = await readFile(file, "utf8");
    expect(text.length).toBeLessThanOrEqual(32_000);
    const row = JSON.parse(text);
    expect(row.runId).toBe("run-big");
    expect(row.status).toBe("settled");
    expect(row.truncated).toBe(true);
    expect(row.timingVersion).toBe(2);
    expect(row.stages.wall_ms.count).toBe(600);
    expect(row.droppedDetails).toBeGreaterThan(0);
    expect(row.steps.length + row.droppedDetails).toBe(600);
  });

  test("a huge opaque field still yields a parseable summary", async () => {
    dir = await mkdtemp(join(tmpdir(), "agentos-runs-"));
    const file = join(dir, "runs.jsonl");
    process.env.AGENTOS_RUNS_LOG = file;
    await appendRunLog({ runId: "run-odd", blob: { a: "x".repeat(40_000) }, long: "y".repeat(40_000) });
    const text = await readFile(file, "utf8");
    expect(text.length).toBeLessThanOrEqual(32_000);
    const row = JSON.parse(text);
    expect(row.runId).toBe("run-odd");
    expect(row.droppedDetails).toBe(2);
  });

  test("prompts and screen content are not written", async () => {
    dir = await mkdtemp(join(tmpdir(), "agentos-runs-"));
    const file = join(dir, "runs.jsonl");
    process.env.AGENTOS_RUNS_LOG = file;
    await appendRunLog({
      runId: "run-1",
      promptPreview: "my private prompt",
      screenText: "ocr words",
      steps: [{ tool: "HostComputer", durationMs: 1, hwnd: 4242, value: "typed" }],
    });
    const text = await readFile(file, "utf8");
    for (const leak of ["my private prompt", "ocr words", "4242", "typed"]) {
      expect(text).not.toContain(leak);
    }
    expect(JSON.parse(text).steps[0].tool).toBe("HostComputer");
  });
});
