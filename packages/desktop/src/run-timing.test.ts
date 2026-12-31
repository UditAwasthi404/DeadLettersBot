import { describe, expect, test } from "bun:test";
import { buildDesktopTrace, exportDesktopTrace } from "./features/settings/export-trace.ts";
import {
  type ClientRunRecord,
  createRunRecorder,
  forgetLatestRun,
  formatDuration,
  parseRunTimings,
  releaseSteps,
} from "./run-timing.ts";

describe("createRunRecorder", () => {
  test("measures ack, first token, tool time, and a second model call", () => {
    let clock = 1_000;
    const recorder = createRunRecorder(() => clock);
    const started = recorder.start("  score please  ");
    expect(started.promptPreview).toBe("score please");
    expect(started.status).toBe("running");
    expect(started.totalMs).toBe(0);

    clock = 1_040;
    const ack = recorder.observe({ type: "activity", runId: "run-9", label: "Working" });
    expect(ack?.record.ackMs).toBe(40);
    expect(ack?.record.runId).toBe("run-9");
    expect(ack?.paint).toBe(true);

    clock = 1_220;
    const first = recorder.observe({ type: "token", runId: "run-9", delta: "The" });
    expect(first?.record.timeToFirstTokenMs).toBe(220);
    expect(first?.record.modelCallCount).toBe(1);
    expect(first?.paint).toBe(true);

    clock = 1_240;
    const more = recorder.observe({ type: "token", runId: "run-9", delta: " score" });
    expect(more?.paint).toBe(false);
    expect(more?.record.modelCallCount).toBe(1);

    clock = 1_300;
    recorder.observe({ type: "toolStart", runId: "run-9", toolName: "SearchWeb" });
    clock = 1_860;
    const ended = recorder.observe({ type: "toolEnd", runId: "run-9", toolName: "SearchWeb" });
    expect(ended?.record.steps).toEqual([
      { tool: "SearchWeb", durationMs: 560, browserEnsureMs: null },
    ]);

    clock = 2_000;
    const reply = recorder.observe({ type: "token", runId: "run-9", delta: "India" });
    expect(reply?.record.modelCallCount).toBe(2);

    clock = 2_100;
    const settled = recorder.observe({
      type: "settled",
      runId: "run-9",
      timings: {
        totalMs: 8_730,
        timeToFirstTokenMs: 900,
        modelCallCount: 4,
        browserColdStartMs: 3_200,
        steps: [{ tool: "Computer", durationMs: 400, browserEnsureMs: 3_200 }],
      },
    });
    expect(settled?.finished).toBe(true);
    expect(settled?.record.source).toBe("server");
    expect(settled?.record.ackMs).toBe(40);
    expect(settled?.record.timeToFirstTokenMs).toBe(900);
    expect(settled?.record.modelCallCount).toBe(4);
    expect(settled?.record.browserColdStartMs).toBe(3_200);
    expect(settled?.record.totalMs).toBe(8_730);
    expect(settled?.record.steps[0]?.tool).toBe("Computer");
    expect(recorder.snapshot()).toBeNull();
  });

  test("marks a cancelled error and ignores a different run id", () => {
    let clock = 0;
    const recorder = createRunRecorder(() => clock);
    recorder.start("hello");
    clock = 10;
    recorder.observe({ type: "activity", runId: "a" });
    expect(recorder.observe({ type: "token", runId: "other", delta: "x" })).toBeNull();
    clock = 50;
    const done = recorder.observe({ type: "error", runId: "a", code: "cancelled" });
    expect(done?.record.status).toBe("cancelled");
    expect(done?.record.source).toBe("client");
    expect(done?.record.totalMs).toBe(50);
  });
});

describe("parseRunTimings", () => {
  test("rejects a partial payload", () => {
    expect(parseRunTimings({ totalMs: 1 })).toBeNull();
    expect(parseRunTimings(null)).toBeNull();
  });
});

describe("formatDuration", () => {
  test("formats milliseconds, seconds, and minutes", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(840)).toBe("840ms");
    expect(formatDuration(1500)).toBe("1.5s");
    expect(formatDuration(873_000)).toBe("14:33");
  });
});

const serverTimings = {
  totalMs: 900,
  timeToFirstTokenMs: null,
  modelCallCount: 1,
  browserColdStartMs: null,
  timingVersion: 2,
  timingSource: "measured",
  runId: "run-42",
  startedAt: "2026-12-30T10:00:00.000Z",
  steps: [
    {
      tool: "HostComputer",
      durationMs: 300,
      browserEnsureMs: null,
      timingVersion: 2,
      timingSource: "measured",
      seq: 1,
      stepIndex: 2,
      kind: "tool",
      action: "click",
      outcome: "ok",
      wallMs: 300,
      exec_ms: 300,
      roundTripMs: 300,
      desktopMs: 300,
      modelCalls: 0,
      grounding: "cdp",
      grounding_tier: 2,
      cache_hit: false,
      desktop: { version: 2, totalMs: 300, stages: { uia: 140, ocr: 180 }, mechanism: "cdp" },
    },
    {
      tool: "HostComputer",
      durationMs: 0,
      browserEnsureMs: null,
      timingVersion: 2,
      timingSource: "measured",
      seq: 2,
      stepIndex: 5,
      kind: "finish_probe",
      outcome: "timeout",
      wallMs: 0,
      exec_ms: 0,
      modelCalls: 1,
      inferenceMs: 400,
      firstUsableMs: 100,
      ttft_ms: 90,
      models: [
        {
          stage: "planning",
          outcome: "ok",
          streaming: true,
          inferenceMs: 400,
          ttftMs: 90,
          firstUsableMs: 100,
          providerId: "xai",
          model: "grok-4.3",
          sessionId: "xai:grok-4.3@main",
        },
      ],
    },
  ],
  turn: {
    wallMs: 900,
    outcome: "ok",
    modelCalls: 1,
    inferenceMs: 400,
    sessions: ["xai:grok-4.3@main"],
    spans: [
      {
        seq: 1,
        stage: "planning",
        startMs: 0,
        durationMs: 400,
        outcome: "ok",
        model: { streaming: true, inferenceMs: 400, ttftMs: 90, firstUsableMs: 100, providerId: "xai", sessionId: "xai:grok-4.3@main" },
      },
    ],
  },
};

function finished(timings?: unknown, runId = "run-42"): ClientRunRecord {
  let clock = 1_700_000_000_000;
  const recorder = createRunRecorder(() => clock);
  recorder.start("my private prompt");
  clock += 20;
  recorder.observe({ type: "toolStart", runId, toolName: "HostComputer" });
  clock += 30;
  recorder.observe({ type: "toolEnd", runId, toolName: "HostComputer" });
  const done = recorder.observe({ type: "settled", runId, timings });
  if (!done) throw new Error("run did not finish");
  return done.record;
}

const base = {
  waterfall: { capture_ms: 10, uia_ms: 20, ttft_ms: 30, exec_ms: 40 },
  route: null,
  grounding: null,
  executionMode: "protected_pc" as const,
  policyRules: [{ app: "Secret Bank App" }],
};

describe("v2 server timings", () => {
  test("keeps measurements and turn spans", () => {
    const record = finished(serverTimings);
    expect(record.timingVersion).toBe(2);
    expect(record.timingSource).toBe("measured");
    expect(record.steps as unknown).toEqual(serverTimings.steps);
    expect(record.turn as unknown).toEqual(serverTimings.turn);
    expect(record.stages?.wall_ms).toEqual({ median: 150, p95: 300, count: 2 });
    expect(releaseSteps(record)).toHaveLength(2);
  });

  test("drops invalid and content-bearing fields", () => {
    const parsed = parseRunTimings({
      ...serverTimings,
      steps: [{ ...serverTimings.steps[0], roundTripMs: -1, reason: "free text here", screenText: "ocr" }],
    });
    const step = parsed?.steps[0] as Record<string, unknown>;
    expect("roundTripMs" in step).toBe(false);
    expect("reason" in step).toBe(false);
    expect("screenText" in step).toBe(false);
  });

  test("durations use the monotonic clock while sentAt stays wall time", () => {
    let mono = 5;
    let wall = 1_700_000_000_000;
    const recorder = createRunRecorder(() => wall, () => mono);
    expect(recorder.start("x").sentAt).toBe(wall);
    mono += 40;
    wall -= 3_600_000;
    expect(recorder.observe({ type: "activity", runId: "r" })?.record.ackMs).toBe(40);
    mono += 60;
    expect(recorder.observe({ type: "settled", runId: "r" })?.record.totalMs).toBe(100);
  });
});

describe("desktop trace export", () => {
  test("exports the actual run and step sequence", () => {
    const run = finished(serverTimings);
    const { manifest, steps } = buildDesktopTrace({ ...base, run });
    expect(manifest.runId).toBe("run-42");
    expect(manifest.startedAt).toBe("2026-12-30T10:00:00.000Z");
    expect(manifest.endedAt).toBe("2026-12-30T10:00:00.900Z");
    expect(manifest.timing).toMatchObject({ version: 2, source: "measured", totalMs: 900, modelCallCount: 1 });
    expect(manifest.providerChain).toEqual(["xai"]);
    expect(steps.map((s) => [s.index, s.measurement?.seq, s.measurement?.stepIndex])).toEqual([
      [1, 1, 2],
      [2, 2, 5],
    ]);
    expect(steps[0]?.measurement?.wallMs).toBe(300);
    expect(steps[1]?.outcome).toEqual({ ok: false, status: "timeout" });
    expect(steps[1]?.decisionRoute?.answeredSessionId).toBe("xai:grok-4.3@main");
    expect(manifest.summary.stages.wall_ms?.p95).toBe(300);
    expect(manifest.summary.stages.ttft_ms.count).toBe(1);
    const text = JSON.stringify({ manifest, steps });
    expect(text).not.toContain("my private prompt");
    expect(text).not.toContain("Secret Bank App");
  });

  test("falls back to the latest finished run when none is passed", () => {
    finished(serverTimings, "run-latest");
    expect(buildDesktopTrace(base).manifest.runId).toBe("run-latest");
  });

  test("client and waterfall-only exports are synthetic; old server runs are legacy", () => {
    const client = finished();
    expect(releaseSteps(client)).toEqual([]);
    const c = buildDesktopTrace({ ...base, run: client });
    expect(c.manifest.runId).toBe("run-42");
    expect(c.manifest.timing?.source).toBe("synthetic");
    expect(c.steps[0]?.timingSource).toBe("synthetic");

    const old = finished({ totalMs: 50, timeToFirstTokenMs: null, modelCallCount: 0, browserColdStartMs: null,
      steps: [{ tool: "Computer", durationMs: 50, browserEnsureMs: null, exec_ms: 50 }] });
    const o = buildDesktopTrace({ ...base, run: old });
    expect(o.manifest.timing).toMatchObject({ version: 1, source: "legacy" });
    expect(o.steps[0]?.timingVersion).toBe(1);

    forgetLatestRun();
    const s = buildDesktopTrace(base);
    expect(s.manifest.runId).toBe("desktop-export");
    expect(s.manifest.timing?.source).toBe("synthetic");
    expect(s.steps[0]?.timingSource).toBe("synthetic");
  });

  test("a running or truncated export is partial", () => {
    const run = finished(serverTimings);
    expect(buildDesktopTrace({ ...base, run, maxSteps: 1 }).manifest.timing).toMatchObject({
      partial: true,
      droppedSteps: 1,
    });
    expect(buildDesktopTrace({ ...base, run: { ...run, status: "running" } }).manifest.timing?.partial).toBe(true);
  });

  test("secrets in stored records are removed before export", () => {
    const run = finished(serverTimings);
    const tampered = {
      ...run,
      steps: [{ ...run.steps[0], tool: "sk-abcdefghijklmnopqrstuvwx", reason: "password:hunter2" }],
    } as ClientRunRecord;
    const text = JSON.stringify(buildDesktopTrace({ ...base, run: tampered }).steps);
    expect(text).not.toContain("sk-abc");
    expect(text).not.toContain("hunter2");
  });

  test("exportDesktopTrace downloads a zip", () => {
    const g = globalThis as Record<string, unknown>;
    const previous = g.document;
    let clicked = "";
    const link = { href: "", download: "", click: () => { clicked = link.download; } };
    g.document = { createElement: () => link };
    try {
      exportDesktopTrace({ ...base, run: finished(serverTimings) });
    } finally {
      g.document = previous;
    }
    expect(clicked).toBe("deadlettersbot.dlbtrace.zip");
  });
});
