import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  exportDlbTrace,
  formatTraceTimeline,
  importDlbTrace,
  importDlbTraceBytes,
  releaseMeasurements,
  replayTrace,
  scanTraceForSecrets,
  traceFromBundle,
  validateTraceBundle,
} from "./dlbtrace.ts";
import { decodePngRgba, encodePngRgba } from "./png-codec.ts";
import { RunTrace } from "./run-trace.ts";
import { decodeZip, encodeZip } from "./zip-codec.ts";

describe("zip codec", () => {
  test("round-trips stored and deflated entries", () => {
    const bytes = encodeZip([
      { name: "manifest.json", data: new TextEncoder().encode('{"ok":true}\n') },
      { name: "steps.jsonl", data: new TextEncoder().encode(`${"step\n".repeat(40)}`) },
    ]);
    const entries = decodeZip(bytes);
    expect(entries.map((entry) => entry.name)).toEqual(["manifest.json", "steps.jsonl"]);
    expect(new TextDecoder().decode(entries[0]?.data ?? new Uint8Array())).toContain('"ok":true');
  });
});

describe(".dlbtrace.zip export/import", () => {
  let dir = "";

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = "";
  });

  test("round-trips a redacted run bundle and prints a timeline", async () => {
    dir = await mkdtemp(join(tmpdir(), "dlbtrace-"));
    const path = join(dir, "run.dlbtrace.zip");
    const trace = new RunTrace("run-zip-1", "type hello in notepad");
    trace.noteInferenceDecision({
      selectedProviderId: "mock",
      answeredBy: "mock",
      estimatedTokens: 120,
      rankedProviderIds: ["mock"],
      skipped: [],
    });
    const pixels = new Uint8Array(8 * 8 * 4).fill(200);
    await exportDlbTrace(
      {
        trace,
        taskPrompt: "type hello in notepad password=hunter2",
        executionMode: "protected_pc",
        outcome: "pass",
        totalTokens: 42,
        costEstimate: 0.001,
        steps: [
          {
            prompt: "type hello password=hunter2",
            args: { action: "type", text: "hello", password: "hunter2" },
            diff: { added: ["Edit"], removed: [], renamed: [] },
            grounding: "uia",
            groundingTier: 3,
            cacheHit: false,
            policy: { tier: 1, decision: "allow", reason: "host reversible local" },
            timings: { capture_ms: 0, uia_ms: 12, ttft_ms: 40, exec_ms: 18 },
            action: { action: "type", text: "hello" },
            outcome: { ok: true, status: "typed" },
          },
        ],
        artifacts: [
          {
            stepIndex: 1,
            rgba: { width: 8, height: 8, pixels },
            passwordRects: [{ x: 2, y: 2, w: 3, h: 2 }],
          },
        ],
      },
      path,
    );

    const imported = await importDlbTrace(path);
    expect(imported.manifest.runId).toBe("run-zip-1");
    expect(imported.manifest.summary.totalSteps).toBe(1);
    expect(imported.steps[0]?.grounding).toBe("uia");
    expect(imported.steps[0]?.policy?.decision).toBe("allow");
    expect(JSON.stringify(imported)).not.toContain("hunter2");
    expect(scanTraceForSecrets(imported)).toEqual([]);

    const png = imported.artifacts["artifacts/step-0001.png"];
    expect(png).toBeTruthy();
    const image = decodePngRgba(png ?? new Uint8Array());
    const masked = (2 * 8 + 2) * 4;
    expect(image.pixels[masked]).toBe(18);
    expect(image.pixels[0]).toBe(200);

    const replay = await replayTrace(path, { print: false });
    expect(replay.ok).toBe(true);
    expect(replay.timeline).toContain("Latency waterfall");
    expect(replay.timeline).toContain("uia");
    const zipBytes = await readFile(path);
    expect(zipBytes.subarray(0, 2).toString("utf8")).toBe("PK");
  });

  test("replay identifies the answering session, shadow proposal, and verified effect", async () => {
    dir = await mkdtemp(join(tmpdir(), "dlbtrace-decision-"));
    const path = join(dir, "decision.dlbtrace.zip");
    const trace = new RunTrace("run-decision", "find INV-085");
    trace.noteInferenceDecision({
      selectedProviderId: "xai",
      answeredBy: "google",
      estimatedTokens: 800,
      rankedProviderIds: ["xai", "google"],
      skipped: [{ providerId: "xai", code: "timeout", detail: "first event timed out" }],
      selectedSessionId: "xai:grok-4.3@main",
      rankedSessionIds: ["xai:grok-4.3@main", "google:gemini-3.8-flash@main"],
      answeredSessionId: "google:gemini-3.8-flash@main",
      attemptedSessionIds: ["xai:grok-4.3@main", "google:gemini-3.8-flash@main"],
    });
    trace.noteTaskRevision({
      version: 2,
      taskId: "task-1",
      runId: "run-decision",
      originalRequest: "find INV-084",
      revision: 1,
      destination: { kind: "host", machineId: "pc-1" },
      destinationSource: "explicit",
      allowedScope: { apps: [], domains: [], actions: [], tools: ["HostComputer"] },
      successConditions: ["required results verified"],
      forbiddenActions: [],
      corrections: [],
      budgets: { remainingTimeMs: 60_000, remainingSteps: 20, remainingCostUsd: 0 },
    });
    await exportDlbTrace(
      {
        trace,
        steps: [
          {
            action: { action: "click", mark: 7 },
            outcome: { ok: true, status: "clicked" },
            timings: { capture_ms: 1, uia_ms: 1, ttft_ms: 1, exec_ms: 1 },
            decisionApi: {
              shadowDecision: {
                version: 2,
                decisionId: "dec-1",
                stepId: "run-decision:1",
                revision: 1,
                operation: { kind: "act", action: "click", args: { mark: 7 } },
                target: { observationId: "obs-1", kind: "mark", ref: "7" },
                observationId: "obs-1",
                reasonCode: "shadow_proposal",
                expectedResult: "verify click",
                deadline: 1_700_000_000_000,
                recovery: "reread",
              },
              decision: {
                version: 2,
                decisionId: "dec-2",
                stepId: "run-decision:1",
                revision: 1,
                operation: { kind: "act", action: "type", args: { text: "INV-085" } },
                target: { observationId: "obs-1", kind: "action", ref: "type" },
                observationId: "obs-1",
                reasonCode: "dispatched",
                expectedResult: "verify type",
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
            },
          },
        ],
      },
      path,
    );
    const imported = await importDlbTrace(path);
    expect(imported.steps[0]?.decisionRoute?.answeredSessionId).toBe(
      "google:gemini-3.8-flash@main",
    );
    expect(imported.steps[0]?.decisionApi?.shadowDecision?.operation.action).toBe("click");
    expect(imported.steps[0]?.decisionApi?.result?.observedEffect.status).toBe("verified");
    expect(imported.taskRevisions?.[0]?.revision).toBe(1);
    const replay = await replayTrace(path, { print: false });
    expect(replay.timeline).toContain("answered google:gemini-3.8-flash@main");
    expect(replay.timeline).toContain("shadow click");
    expect(replay.timeline).toContain("differed shadow click vs dispatched type");
    expect(replay.timeline).toContain("effect verified after obs-2");
    expect(replay.timeline).toContain("skipped xai:timeout");
  });

  test("fails closed when a secret is injected into an exported bundle", async () => {
    dir = await mkdtemp(join(tmpdir(), "dlbtrace-leak-"));
    const path = join(dir, "leak.dlbtrace.zip");
    const trace = new RunTrace("run-leak", "safe prompt");
    const exported = await exportDlbTrace(
      {
        trace,
        steps: [
          {
            prompt: "ok",
            action: { action: "click" },
            outcome: { ok: true, status: "ok" },
            timings: { capture_ms: 1, uia_ms: 1, ttft_ms: 1, exec_ms: 1 },
          },
        ],
      },
      path,
    );
    const leaked = {
      ...exported.bundle,
      steps: exported.bundle.steps.map((step) => ({
        ...step,
        prompt: "password=hunter2",
      })),
    };
    expect(scanTraceForSecrets(leaked).length).toBeGreaterThan(0);
  });
});

describe("png codec", () => {
  test("encodes and decodes RGBA pixels", () => {
    const pixels = new Uint8Array(4 * 4 * 4).fill(90);
    const png = encodePngRgba({ width: 4, height: 4, pixels });
    const decoded = decodePngRgba(png);
    expect(decoded.width).toBe(4);
    expect(decoded.pixels[0]).toBe(90);
  });
});

describe("versioned trace timing", () => {
  function measured() {
    const trace = new RunTrace("run-real-7", "private prompt text");
    trace.noteInference();
    trace.noteInferenceDecision({
      selectedProviderId: "xai",
      answeredBy: "xai",
      estimatedTokens: 10,
      rankedProviderIds: ["xai"],
      skipped: [],
      answeredSessionId: "xai:grok-4.3@main",
      attemptedSessionIds: ["xai:grok-4.3@main"],
    });
    trace.noteTool("HostComputer", 300, {
      timingVersion: 2,
      stepIndex: 4,
      action: "click",
      outcome: "ok",
      roundTripMs: 300,
      desktopMs: 300,
      modelCalls: 0,
      grounding: "cdp",
      grounding_tier: 2,
      desktop: { version: 2, totalMs: 300, stages: { uia: 140, ocr: 180 }, mechanism: "cdp" },
    });
    trace.noteTool("SearchWeb", 80, {
      timingVersion: 2,
      stepIndex: 6,
      outcome: "timeout",
      reason: "timeout",
      modelCalls: 1,
      inferenceMs: 500,
      firstUsableMs: 200,
      ttft_ms: 120,
      models: [
        {
          stage: "planning",
          outcome: "ok",
          streaming: true,
          inferenceMs: 500,
          ttftMs: 120,
          firstUsableMs: 200,
          providerId: "xai",
          model: "grok-4.3",
          sessionId: "xai:grok-4.3@main",
        },
      ],
    });
    trace.noteTool("HostComputer", 0, { timingVersion: 2, stepIndex: 9, outcome: "cancelled" });
    trace.restoreTurnTiming({
      totalMs: 1200,
      modelCallCount: 1,
      timeToFirstTokenMs: null,
      browserColdStartMs: null,
      turn: {
        wallMs: 1200,
        outcome: "cancelled",
        modelCalls: 1,
        inferenceMs: 500,
        spans: [
          {
            seq: 1,
            stage: "planning",
            startMs: 0,
            durationMs: 500,
            outcome: "ok",
            toolSeq: 2,
            model: {
              streaming: true,
              inferenceMs: 500,
              ttftMs: 120,
              firstUsableMs: 200,
              sessionId: "xai:grok-4.3@main",
            },
          },
          { seq: 2, stage: "dispatch", startMs: 500, durationMs: 300, outcome: "ok", toolSeq: 1 },
        ],
      },
    });
    return trace;
  }

  test("preserves the run, order, outcomes and wall time", async () => {
    const trace = measured();
    const { bytes } = await exportDlbTrace({ trace });
    const bundle = importDlbTraceBytes(bytes);
    expect(validateTraceBundle(bundle)).toEqual([]);
    expect(bundle.manifest.runId).toBe("run-real-7");
    expect(bundle.manifest.timing).toMatchObject({ version: 2, source: "measured", totalMs: 1200 });
    expect(bundle.steps.map((s) => s.measurement?.seq)).toEqual([1, 2, 3]);
    expect(bundle.steps.map((s) => s.measurement?.stepIndex)).toEqual([4, 6, 9]);
    expect(bundle.steps.map((s) => s.outcome.status)).toEqual(["ok", "timeout", "cancelled"]);
    expect(bundle.steps[1]?.outcome.ok).toBe(false);
    // A model-free step must not borrow another step's route.
    expect(bundle.steps[0]?.decisionRoute).toBeNull();
    expect(bundle.steps[1]?.decisionRoute?.answeredSessionId).toBe("xai:grok-4.3@main");
    expect(bundle.steps[2]?.decisionRoute).toBeNull();
    expect(bundle.manifest.summary.stages.wall_ms).toEqual({ median: 80, p95: 300, count: 3 });
    expect(bundle.manifest.summary.stages.ttft_ms.count).toBe(1);
    expect(bundle.manifest.summary.stages.turn?.dispatch?.median).toBe(300);

    const restored = traceFromBundle(bundle);
    expect(restored.runId).toBe("run-real-7");
    expect(restored.snapshot()).toEqual(trace.snapshot());
    const again = await exportDlbTrace({ trace: restored });
    expect(again.bundle.steps).toEqual(bundle.steps);
  });

  test("the timeline shows wall time and marks unknown samples", async () => {
    const { bundle } = await exportDlbTrace({ trace: measured() });
    const text = formatTraceTimeline(bundle);
    expect(text).toContain("timing v2");
    expect(text).toContain("wall 300ms");
    expect(text).toContain("uia 140ms");
    expect(text).toContain("ocr 180ms");
    expect(text).toContain("mechanism cdp");
    expect(text).toContain("xai:grok-4.3@main");
    expect(text).toContain("timeout");
    expect(text).toContain("unknown");
    expect(text).not.toContain("620ms");
  });

  test("a partial export is marked and excluded from release measurements", async () => {
    const { bytes } = await exportDlbTrace({ trace: measured(), maxSteps: 2 });
    const bundle = importDlbTraceBytes(bytes);
    expect(validateTraceBundle(bundle)).toEqual([]);
    expect(bundle.steps).toHaveLength(2);
    expect(bundle.manifest.timing).toMatchObject({ partial: true, droppedSteps: 1 });
    expect(formatTraceTimeline(bundle)).toContain("partial");
    const release = releaseMeasurements(bundle);
    expect(release.steps).toEqual([]);
    expect(release.excluded.partial).toBe(2);
    expect(releaseMeasurements(bundle, { allowPartial: true }).steps).toHaveLength(2);
    const again = await exportDlbTrace({ trace: traceFromBundle(bundle) });
    expect(again.bundle.manifest.timing).toMatchObject({ partial: true, droppedSteps: 1 });
  });

  test("an export missing spans keeps them unknown", async () => {
    const trace = new RunTrace("run-sparse", "p");
    trace.noteTool("HostComputer", 25, { timingVersion: 2 });
    const { bundle } = await exportDlbTrace({ trace, partial: true });
    expect(bundle.manifest.timing?.partial).toBe(true);
    expect(bundle.manifest.summary.stages.round_trip_ms).toEqual({ median: null, p95: null, count: 0 });
    expect(bundle.steps[0]?.measurement?.roundTripMs).toBeUndefined();
    expect(formatTraceTimeline(bundle)).toContain("round trip unknown");
  });

  test("legacy bundles import as v1 without summing nested time", async () => {
    const trace = new RunTrace("run-old", "old");
    const { bundle } = await exportDlbTrace({
      trace,
      steps: [{ action: { tool: "HostComputer" }, timings: { capture_ms: 100, uia_ms: 80, ttft_ms: 50, exec_ms: 300 } }],
    });
    expect(bundle.steps[0]?.timingVersion).toBe(1);
    // Strip the markers to mimic a bundle written before versioning.
    const { timing: _t, ...manifest } = bundle.manifest;
    const old = {
      ...bundle,
      manifest,
      steps: bundle.steps.map(({ timingVersion: _v, timingSource: _s, measurement: _m, ...rest }) => rest),
    };
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    const imported = importDlbTraceBytes(
      encodeZip([
        { name: "manifest.json", data: enc(old.manifest) },
        { name: "steps.jsonl", data: enc(old.steps[0]) },
      ]),
    );
    expect(validateTraceBundle(imported)).toEqual([]);
    const step = traceFromBundle(imported).snapshot().steps[0];
    expect(step).toMatchObject({ timingVersion: 1, timingSource: "legacy", durationMs: 300, exec_ms: 300 });
    const release = releaseMeasurements(imported);
    expect(release.steps).toEqual([]);
    expect(release.excluded.legacy).toBe(1);
    expect(formatTraceTimeline(imported)).toContain("timing v1");
  });

  test("synthetic aggregates are excluded even when they claim v2", async () => {
    const { bundle } = await exportDlbTrace({ trace: measured(), timingSource: "synthetic" });
    const release = releaseMeasurements(bundle);
    expect(release.steps).toEqual([]);
    expect(release.excluded.synthetic).toBe(3);
    const real = releaseMeasurements((await exportDlbTrace({ trace: measured() })).bundle);
    expect(real.steps).toHaveLength(3);
    expect(real.turn?.wallMs).toBe(1200);
    expect(real.stages.wall_ms?.count).toBe(3);
  });

  test("measurements are sanitized and scanned for secrets", async () => {
    const { bundle } = await exportDlbTrace({
      trace: new RunTrace("run-s", "p"),
      performanceOnly: true,
      taskPrompt: "do not export this",
      steps: [
        {
          prompt: "do not export this",
          args: { text: "typed value" },
          action: { tool: "HostComputer", text: "typed value" },
          outcome: { ok: true, status: "ok", detail: "ocr detail" },
          measurement: {
            tool: "HostComputer",
            durationMs: 10,
            browserEnsureMs: null,
            timingVersion: 2,
            reason: "password:hunter2",
            screenText: "ocr detail",
          } as never,
        },
      ],
    });
    expect(scanTraceForSecrets(bundle)).toEqual([]);
    const text = JSON.stringify(bundle);
    for (const leak of ["do not export", "typed value", "ocr detail", "hunter2"]) {
      expect(text).not.toContain(leak);
    }
    const leaked = {
      ...bundle,
      steps: bundle.steps.map((s) => ({
        ...s,
        measurement: { ...s.measurement, reason: "password=hunter2" },
      })),
    } as typeof bundle;
    expect(scanTraceForSecrets(leaked)).toEqual(["steps.jsonl#1"]);
  });
});
