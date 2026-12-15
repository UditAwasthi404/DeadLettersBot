import { describe, expect, test } from "bun:test";
import { createRunRecorder, formatDuration, parseRunTimings } from "./run-timing.ts";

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
