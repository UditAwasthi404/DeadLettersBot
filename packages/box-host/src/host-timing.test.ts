import { describe, expect, test } from "bun:test";
import { FallbackSession, type InferenceSession, type InferenceStreamEvent } from "@agentos/inference";
import {
  exportDlbTrace,
  formatTraceTimeline,
  importDlbTraceBytes,
  releaseMeasurements,
  scanTraceForSecrets,
  traceFromBundle,
  validateTraceBundle,
} from "./dlbtrace.ts";
import { encodeHostResult, readHostResult } from "./host-evidence.ts";
import {
  classifyTimingError,
  hostTimingFor,
  hostToolTiming,
  monotonicNow,
  releaseHostTiming,
  startHostTiming,
  unionMs,
} from "./host-timing.ts";
import { RunTrace } from "./run-trace.ts";

function fakeClock(start = 1_000) {
  let at = start;
  return {
    now: () => at,
    advance: (ms: number) => {
      at += ms;
    },
  };
}

function setup(runId = "run-t") {
  const clock = fakeClock();
  const timing = startHostTiming(runId, { clock: clock.now });
  const trace = new RunTrace(runId, "prompt");
  timing.attach(trace);
  return { clock, timing, trace };
}

const telemetry = {
  version: 2 as const,
  totalMs: 300,
  stages: { uia: 140, ocr: 180 },
  mechanism: "cdp" as const,
  attempts: [{ mechanism: "cdp" as const, outcome: "issued" as const }],
  cache: "none" as const,
  bytes: 512,
};

describe("clock and spans", () => {
  test("the default clock is monotonic", () => {
    const a = monotonicNow();
    const b = monotonicNow();
    expect(b).toBeGreaterThanOrEqual(a);
    expect(a).toBeLessThan(Date.now());
  });

  test("setup starts at drain time and total uses the monotonic clock", () => {
    const clock = fakeClock();
    const timing = startHostTiming("run-drain", { clock: clock.now, queueMs: 120 });
    clock.advance(800); // VM and provider preparation before the trace exists
    const trace = new RunTrace("run-drain", "p", 0);
    timing.attach(trace);
    clock.advance(200);
    timing.endSetup();
    clock.advance(50);
    timing.finish("ok");
    clock.advance(10_000);
    const snap = trace.snapshot();
    expect(snap.totalMs).toBe(1050);
    expect(snap.turn?.wallMs).toBe(1050);
    expect(snap.turn?.queueMs).toBe(120);
    expect(snap.turn?.outcome).toBe("ok");
    const setupSpan = snap.turn?.spans.find((span) => span.stage === "setup");
    expect(setupSpan).toMatchObject({ startMs: 0, durationMs: 1000, outcome: "ok" });
    expect(snap.stages?.turn?.queue?.median).toBe(120);
  });

  test("queue delay is unknown unless supplied, and implausible enqueue times are ignored", () => {
    const { trace } = setup();
    expect(trace.snapshot().turn?.queueMs).toBeUndefined();
    const timing = startHostTiming("q", { clock: fakeClock().now, wallNow: () => 50_000 });
    timing.noteEnqueuedAt(new Date(60_000));
    expect(timing.snapshot().queueMs).toBeUndefined();
    timing.noteEnqueuedAt(new Date(49_000));
    expect(timing.snapshot().queueMs).toBe(1000);
  });

  test("nested and parallel spans do not inflate wall time", () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    const outer = timing.start("observation");
    const a = outer.child("verify");
    const b = timing.start("intent");
    clock.advance(140);
    a.end();
    clock.advance(40);
    b.end();
    clock.advance(120);
    outer.end();
    outer.end("failed");
    timing.finish("ok");
    const turn = trace.snapshot().turn;
    expect(turn?.wallMs).toBe(300);
    expect(turn?.coveredMs).toBe(300);
    const child = turn?.spans.find((span) => span.stage === "verify");
    const parent = turn?.spans.find((span) => span.stage === "observation");
    expect(parent).toBeDefined();
    expect(child?.parent).toBe(parent?.seq as number);
    expect(parent?.outcome).toBe("ok");
    expect(turn?.spans.map((span) => span.seq)).toEqual([1, 2, 3, 4]);
    expect(unionMs([[0, 140], [100, 280], [290, 300]])).toBe(290);
  });

  test("approval and human waits are separate from active time", () => {
    const { clock, timing } = setup();
    timing.endSetup();
    clock.advance(100);
    const approval = timing.start("approval");
    clock.advance(1000);
    approval.end();
    const human = timing.start("human_wait");
    clock.advance(500);
    human.end();
    timing.finish("ok");
    expect(timing.snapshot()).toMatchObject({
      wallMs: 1600,
      approvalMs: 1000,
      humanWaitMs: 500,
      activeMs: 100,
    });
  });

  test("measure records failures and cancellation, and finish closes open spans", async () => {
    const { clock, timing } = setup();
    timing.endSetup();
    await expect(
      timing.measure("intent", async () => {
        clock.advance(30);
        throw new Error("provider exploded with secret text");
      }),
    ).rejects.toThrow("exploded");
    const value = await timing.measure(
      "approval",
      async () => {
        clock.advance(20);
        return "deny";
      },
      { classify: (v) => (v === "deny" ? "rejected" : "ok") },
    );
    expect(value).toBe("deny");
    timing.start("report");
    clock.advance(5);
    timing.finish("cancelled");
    const spans = timing.snapshot().spans;
    expect(spans.map((span) => [span.stage, span.outcome, span.durationMs])).toEqual([
      ["setup", "ok", 0],
      ["intent", "failed", 30],
      ["approval", "rejected", 20],
      ["report", "cancelled", 5],
    ]);
    expect(JSON.stringify(spans)).not.toContain("exploded");
  });

  test("errors are classified without copying their text", () => {
    const timeout = new Error("x");
    timeout.name = "TimeoutError";
    expect(classifyTimingError(timeout)).toBe("timeout");
    expect(classifyTimingError(new Error("x"), { cancelSignal: AbortSignal.abort() })).toBe("cancelled");
    expect(classifyTimingError(undefined, { signal: AbortSignal.abort(timeout) })).toBe("timeout");
    expect(classifyTimingError(new Error("boom"))).toBe("failed");
  });

  test("a registry hands the recorder from worker to runner", () => {
    const timing = startHostTiming("run-reg", { register: true });
    expect(hostTimingFor("run-reg")).toBe(timing);
    releaseHostTiming("run-reg");
    expect(hostTimingFor("run-reg")).toBeUndefined();
  });

  test("spans beyond the cap are counted but still summarized", () => {
    const clock = fakeClock();
    const timing = startHostTiming("cap", { clock: clock.now, maxSpans: 3 });
    const trace = new RunTrace("cap", "p");
    timing.attach(trace);
    timing.endSetup();
    for (let i = 0; i < 5; i += 1) timing.record("verify", 10);
    const snap = trace.snapshot();
    expect(snap.turn?.spans).toHaveLength(3);
    expect(snap.turn?.droppedSpans).toBe(3);
    expect(snap.stages?.turn?.verify?.count).toBe(5);
  });
});

describe("model attempts", () => {
  test("a fast timeout then full success keeps both attempts and no stale first token", async () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    timing.beginStep(3);
    const fast = timing.startModel("fast", {
      streaming: true,
      providerId: "groq",
      model: "llama-fast",
      sessionId: "groq:llama-fast@executor",
    });
    clock.advance(150);
    fast.observe({ type: "token", delta: "{" });
    clock.advance(4850);
    fast.end("timeout", "budget");
    const full = timing.startModel("planning", {
      streaming: true,
      providerId: "xai",
      model: "grok-4.3",
      sessionId: "xai:grok-4.3@main",
    });
    full.observe({ type: "usage" });
    clock.advance(300);
    full.observe({ type: "reasoning", delta: "hm" });
    clock.advance(400);
    full.observe({ type: "toolCall" });
    clock.advance(100);
    full.end("ok");
    clock.advance(200);
    timing.recordTool("HostComputer", 200, { ok: true }, { action: "click" });
    timing.recordTool("HostComputer", 0, { ok: true }, { action: "key" });

    const snap = trace.snapshot();
    const [first, second] = snap.steps;
    expect(first?.stepIndex).toBe(3);
    expect(first?.modelCalls).toBe(2);
    expect(first?.inferenceMs).toBe(5800);
    expect(first?.models?.map((m) => [m.stage, m.outcome, m.sessionId])).toEqual([
      ["fast", "timeout", "groq:llama-fast@executor"],
      ["planning", "ok", "xai:grok-4.3@main"],
    ]);
    expect(first?.models?.[0]).toMatchObject({ inferenceMs: 5000, ttftMs: 150 });
    expect(first?.models?.[0]?.firstUsableMs).toBeUndefined();
    expect(first?.ttft_ms).toBe(300);
    expect(first?.firstUsableMs).toBe(700);
    expect(first?.turnStages).toMatchObject({ fast: 5000, planning: 800 });
    expect(second?.modelCalls).toBe(0);
    expect(second?.ttft_ms).toBeUndefined();
    expect(second?.inferenceMs).toBeUndefined();
    expect(snap.turn?.modelCalls).toBe(2);
    expect(snap.modelCallCount).toBe(2);
    expect(snap.turn?.inferenceMs).toBe(5800);
    expect(snap.turn?.firstUsableMs).toBe(5700);
    expect(snap.turn?.sessions).toEqual(["groq:llama-fast@executor", "xai:grok-4.3@main"]);
  });

  test("a failed attempt's first token never carries over to the step", () => {
    const { clock, timing, trace } = setup();
    timing.beginStep(0);
    const fast = timing.startModel("fast", { streaming: true });
    clock.advance(100);
    fast.firstToken();
    fast.end("rejected", "unparsed");
    const local = timing.startModel("local", { streaming: false, providerId: "ollama", model: "qwen3:4b" });
    clock.advance(250);
    local.firstToken();
    local.usable();
    local.end("ok");
    timing.recordTool("HostComputer", 0, { ok: true });
    const step = trace.snapshot().steps[0];
    expect(step?.ttft_ms).toBeUndefined();
    expect(step?.firstUsableMs).toBeUndefined();
    expect(step?.models?.[1]).toEqual({
      stage: "local",
      outcome: "ok",
      streaming: false,
      inferenceMs: 250,
      providerId: "ollama",
      model: "qwen3:4b",
    });
  });

  test("local attempts record real elapsed time on exceptions and skip non-attempts", async () => {
    const { clock, timing } = setup();
    timing.endSetup();
    const opts = { model: "qwen3:4b-instruct" };
    await timing.localAttempt(opts, async () => null);
    await timing.localAttempt(opts, async () => ({ args: { action: "click" }, reason: "shortcut", ms: 0 }));
    await timing.localAttempt(opts, async () => {
      clock.advance(4000);
      return { args: null, reason: "The operation timed out.", ms: 0 };
    });
    await timing.localAttempt(opts, async () => {
      clock.advance(300);
      return { args: null, reason: "click on Alice is unrelated", ms: 300 };
    });
    await timing.localAttempt(opts, async () => {
      clock.advance(200);
      return { args: { action: "click" }, reason: "local", ms: 200 };
    });
    const spans = timing.snapshot().spans.filter((span) => span.stage === "local");
    expect(spans.map((span) => [span.outcome, span.durationMs, span.reason])).toEqual([
      ["timeout", 4000, "timeout"],
      ["rejected", 300, "handoff"],
      ["ok", 200, undefined],
    ]);
    expect(spans[0]?.model).toMatchObject({ streaming: false, inferenceMs: 4000, providerId: "ollama" });
    expect(spans[2]?.model?.ttftMs).toBeUndefined();
    expect(JSON.stringify(spans)).not.toContain("Alice");
  });

  test("identity comes from the fallback decision that actually answered", async () => {
    const { clock, timing } = setup();
    const make = (id: string, model: string, fail: boolean): InferenceSession => ({
      providerId: id,
      purpose: "main",
      model,
      async *streamComplete(): AsyncIterable<InferenceStreamEvent> {
        if (fail) throw new Error("503 service unavailable");
        clock.advance(40);
        yield { type: "token", delta: "hello" };
        clock.advance(60);
      },
    });
    const session = new FallbackSession("main", [make("alpha", "m-one", true), make("beta", "m-two", false)]);
    const call = timing.startModel("planning", { session });
    for await (const _ of call.watch(session.streamComplete([{ role: "user", content: "hi" }]))) {
      // drain
    }
    call.end("ok");
    const model = timing.snapshot().spans.find((span) => span.stage === "planning")?.model;
    expect(model).toMatchObject({
      providerId: "beta",
      model: "m-two",
      sessionId: "beta:m-two@main",
      attemptedSessionIds: ["alpha:m-one@main", "beta:m-two@main"],
      ttftMs: 40,
      firstUsableMs: 40,
      inferenceMs: 100,
    });
    expect(model?.attempts?.map((a) => a.outcome)).toEqual(["failed", "ok"]);

    // A later call that never reached the provider must not inherit the old decision.
    const stale = timing.startModel("planning", { session });
    stale.end("cancelled");
    const last = timing.snapshot().spans.at(-1)?.model;
    expect(last?.sessionId).toBeUndefined();
    expect(last?.providerId).toBeUndefined();
  });

  test("measureModel follows cloned fallback sessions used by intent and verification", async () => {
    const { clock, timing } = setup();
    const inner: InferenceSession = {
      providerId: "gamma",
      purpose: "main",
      model: "m-three",
      async *streamComplete() {
        clock.advance(25);
        yield { type: "token", delta: "{}" };
        clock.advance(5);
      },
    };
    const session = new FallbackSession("main", [inner]);
    const result = await timing.measureModel("intent", { session }, async (watched) => {
      expect(watched).toBeInstanceOf(FallbackSession);
      const brisk = (watched as FallbackSession).withFirstEventTimeout(1000);
      for await (const _ of brisk.streamComplete([{ role: "user", content: "hi" }])) {
        // drain
      }
      return "brief";
    });
    expect(result).toBe("brief");
    const span = timing.snapshot().spans.find((s) => s.stage === "intent");
    expect(span?.model).toMatchObject({ sessionId: "gamma:m-three@main", ttftMs: 25, inferenceMs: 30 });
    expect(Object.hasOwn(session, "streamComplete")).toBe(false);
  });

  test("no model call means zero calls and no inference samples", async () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    timing.beginStep(0);
    const result = await timing.roundTrip({ action: "launch" }, async () => {
      clock.advance(100);
      return { ok: true };
    });
    timing.recordTool("HostComputer", 100, result);
    const snap = trace.snapshot();
    expect(snap.modelCallCount).toBe(0);
    expect(snap.turn?.modelCalls).toBe(0);
    expect(snap.turn?.inferenceMs).toBeUndefined();
    expect(snap.steps[0]?.modelCalls).toBe(0);
    expect(snap.steps[0]?.ttft_ms).toBeUndefined();
    expect(snap.stages?.ttft_ms.count).toBe(0);
    expect(snap.stages?.inference_ms).toEqual({ median: null, p95: null, count: 0 });
  });
});

describe("host results", () => {
  test("grounding follows the mechanism that ran, not argument inference", () => {
    const fields = hostToolTiming({
      ok: true,
      grounding: "uia",
      grounding_tier: 3,
      capture_ms: 99,
      exec_ms: 999,
      telemetry,
      effect: { kind: "navigation", status: "verified", complete: true },
      sources: { dom: "complete" },
      identity: { window: "w-secretish", epoch: 1 },
    });
    expect(fields).toMatchObject({
      timingVersion: 2,
      grounding: "cdp",
      grounding_tier: 2,
      desktopMs: 300,
      uia_ms: 140,
      cache_hit: false,
      outcome: "ok",
      desktop: telemetry,
      effect: { kind: "navigation", status: "verified", complete: true },
      sources: { dom: "complete" },
    });
    expect(fields.capture_ms).toBeUndefined();
    expect(JSON.stringify(fields)).not.toContain("w-secretish");

    const legacy = hostToolTiming({ ok: true, grounding: "uia", grounding_tier: 3, exec_ms: 50 });
    expect(legacy.grounding).toBeUndefined();
    expect(legacy.grounding_tier).toBeUndefined();
    expect(legacy.desktopMs).toBeUndefined();
    expect(legacy.cache_hit).toBeUndefined();

    const pointer = hostToolTiming({ ok: true, telemetry: { ...telemetry, mechanism: "pointer" } });
    expect(pointer.grounding).toBeUndefined();
    expect(pointer.desktop?.mechanism).toBe("pointer");
  });

  test("outcomes map from result flags", () => {
    expect(hostToolTiming({ ok: false, stopped: true }).outcome).toBe("cancelled");
    expect(hostToolTiming({ ok: false, timedOut: true }).outcome).toBe("timeout");
    expect(hostToolTiming({ ok: false, refused: true })).toMatchObject({ outcome: "rejected", reason: "refused" });
    expect(hostToolTiming({ ok: false, lostAck: true })).toMatchObject({ outcome: "failed", reason: "lost_ack" });
    expect(hostToolTiming({ error: "Some private text" })).toMatchObject({ outcome: "failed" });
    expect(JSON.stringify(hostToolTiming({ error: "Some private text" }))).not.toContain("private");
    expect(hostToolTiming(null).outcome).toBe("failed");
  });

  test("wrapped tool payloads are understood", () => {
    const wrapped = {
      trust: "untrusted_external_data",
      source: "host_screen",
      content: `[UNTRUSTED_EXTERNAL_DATA]\n${JSON.stringify({ ok: true, telemetry })}\n[/UNTRUSTED_EXTERNAL_DATA]`,
    };
    expect(hostToolTiming(wrapped).desktop?.mechanism).toBe("cdp");
  });

  test("round trip is measured at the host and desktop time stays local", () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    timing.beginStep(1);
    const trip = timing.startRoundTrip({ action: "click" });
    trip.sent();
    clock.advance(340);
    trip.received();
    clock.advance(6);
    // A wildly skewed desktop timestamp must be ignored.
    trip.end({ ok: true, telemetry, observation: { capturedAt: 9_999_999_999_999 } });
    // The settled result lost its telemetry; the recorder kept it.
    timing.recordTool("HostComputer", 346, { ok: true });
    const step = trace.snapshot().steps[0];
    expect(step).toMatchObject({
      action: "click",
      wallMs: 346,
      roundTripMs: 340,
      desktopMs: 300,
      grounding: "cdp",
    });
    expect(step?.turnStages).toEqual({ dispatch: 340, receipt: 6 });
    expect(JSON.stringify(step)).not.toContain("9999999999999");
  });

  test("approval inside a dispatch is attributed to the tool", async () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    timing.beginStep(0);
    await timing.roundTrip({ action: "run" }, async () => {
      clock.advance(50);
      return { ok: false, needsConfirmation: true, telemetry: { ...telemetry, totalMs: 40, mechanism: "none" } };
    });
    await timing.measure("approval", async () => {
      clock.advance(2000);
      return "allow_once";
    });
    const result = await timing.roundTrip({ action: "run" }, async () => {
      clock.advance(310);
      return { ok: true, telemetry: { ...telemetry, mechanism: "shell" } };
    });
    timing.recordTool("HostComputer", 2360, result);
    const step = trace.snapshot().steps[0];
    expect(step).toMatchObject({ roundTripMs: 360, desktopMs: 340, approvalMs: 2000, outcome: "ok" });
    expect(step?.desktop?.mechanism).toBe("shell");
  });

  test("a thrown round trip is recorded", async () => {
    const { clock, timing } = setup();
    await expect(
      timing.roundTrip({ action: "screenshot" }, async () => {
        clock.advance(15);
        throw new Error("redis down");
      }),
    ).rejects.toThrow();
    expect(timing.snapshot().spans.at(-1)).toMatchObject({
      stage: "observation",
      outcome: "failed",
      durationMs: 15,
    });
  });

  test("finish probes become their own step and leave the answer's model call alone", async () => {
    const { clock, timing, trace } = setup();
    timing.endSetup();
    timing.beginStep(4);
    const call = timing.startModel("planning", { streaming: true });
    clock.advance(100);
    call.end("ok");
    const probe = await timing.finishProbe(
      () =>
        timing.roundTrip({ action: "screenshot" }, async () => {
          clock.advance(320);
          return { ok: true, telemetry, screenText: "private screen" };
        }),
      { fresh: () => false },
    );
    expect(probe.ok).toBe(true);
    const snap = trace.snapshot();
    expect(snap.steps).toHaveLength(1);
    expect(snap.steps[0]).toMatchObject({
      tool: "HostComputer",
      kind: "finish_probe",
      action: "screenshot",
      wallMs: 320,
      roundTripMs: 320,
      outcome: "failed",
      reason: "stale_probe",
      modelCalls: 0,
    });
    const spans = snap.turn?.spans.filter((span) => span.stage === "finish_probe") ?? [];
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ durationMs: 320, roundTripMs: 320, toolSeq: 1, outcome: "failed" });
    expect(snap.stages?.turn?.finish_probe?.count).toBe(1);
    expect(JSON.stringify(snap)).not.toContain("private screen");
  });

  test("a timed fake request round-trips through export without inflation", async () => {
    const { clock, timing, trace } = setup("run-e2e");
    timing.endSetup();
    timing.beginStep(0);
    const result = await timing.roundTrip({ action: "click" }, async () => {
      clock.advance(300);
      return readHostResult(
        encodeHostResult({
          type: "hostComputerResult",
          runId: "run-e2e",
          actionId: "a1",
          ok: true,
          result: {
            ok: true,
            telemetry,
            capture_ms: 250,
            uia_ms: 140,
            exec_ms: 300,
            screenText: "Invoice for Alice",
          },
        }),
        "pc",
      );
    });
    timing.recordTool("HostComputer", 300, result);
    timing.finish("ok");
    const exported = await exportDlbTrace({ trace });
    const bundle = importDlbTraceBytes(exported.bytes);
    expect(scanTraceForSecrets(bundle)).toEqual([]);
    expect(bundle.manifest.timing?.totalMs).toBe(300);
    expect(bundle.manifest.summary.stages.wall_ms?.median).toBe(300);
    const again = traceFromBundle(bundle).snapshot();
    expect(again.totalMs).toBe(300);
    expect(again.steps).toEqual(trace.snapshot().steps);
    expect(again.steps[0]?.durationMs).toBe(300);
    expect(again.turn).toEqual(trace.snapshot().turn as NonNullable<typeof again.turn>);
    expect(JSON.stringify(bundle.steps)).not.toContain("Alice");
  });

  test("desktop exports import cleanly and keep their timing source", async () => {
    // Loaded at runtime because the desktop sources sit outside this package's root.
    const desktop = (path: string) => import(new URL(`../../desktop/src/${path}`, import.meta.url).href);
    const { createRunRecorder, forgetLatestRun } = await desktop("run-timing.ts");
    const { buildDesktopTrace } = await desktop("features/settings/export-trace.ts");
    const { clock, timing, trace } = setup("run-desk");
    timing.beginStep(3);
    const call = timing.startModel("planning", { providerId: "xai", sessionId: "xai:grok-4.3@main" });
    clock.advance(50);
    call.observe({ type: "token", delta: "x" });
    call.settle();
    const result = await timing.roundTrip({ action: "click" }, async () => {
      clock.advance(300);
      return { ok: true, telemetry };
    });
    timing.recordTool("HostComputer", 300, result);
    timing.finish("ok");
    const snapshot = JSON.parse(JSON.stringify(trace.snapshot()));
    const input = {
      waterfall: { exec_ms: 10 },
      route: { selectedProviderId: "xai", skipped: ["nvidia"], reasons: ["free text"] },
      grounding: { tier: "uia" },
      executionMode: "protected_pc",
      policyRules: [{ app: "Bank" }],
    };
    const through = (timings?: unknown) => {
      const recorder = createRunRecorder();
      recorder.start("private prompt");
      const run = recorder.observe({ type: "settled", runId: "run-desk", timings }).record;
      const bundle = importDlbTraceBytes(buildDesktopTrace({ ...input, run }).bytes);
      expect(validateTraceBundle(bundle)).toEqual([]);
      expect(scanTraceForSecrets(bundle)).toEqual([]);
      expect(formatTraceTimeline(bundle)).toContain("run-desk");
      return bundle;
    };
    const measured = through(snapshot);
    expect(releaseMeasurements(measured).steps).toEqual(trace.snapshot().steps);
    expect(traceFromBundle(measured).snapshot()).toEqual(trace.snapshot());
    expect(through({ ...snapshot, steps: [] }).steps).toEqual([]);
    const legacy = through({ totalMs: 5, timeToFirstTokenMs: null, modelCallCount: 0, browserColdStartMs: null,
      steps: [{ tool: "Computer", durationMs: 5, browserEnsureMs: null }] });
    expect(releaseMeasurements(legacy).excluded.legacy).toBe(1);
    expect(through().manifest.timing?.source).toBe("synthetic");
    forgetLatestRun();
    const synthetic = importDlbTraceBytes(buildDesktopTrace(input).bytes);
    expect(validateTraceBundle(synthetic)).toEqual([]);
    expect(releaseMeasurements(synthetic).excluded.synthetic).toBe(1);
  });
});
