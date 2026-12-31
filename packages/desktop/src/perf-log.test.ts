import { expect, test } from "bun:test";
import { perfLogLine } from "./perf-log.ts";

test("prompts, screen content and credentials are not written", () => {
  const runId = "12345678-1234-4123-8123-123456789012";
  const line = perfLogLine({
    runId,
    promptPreview: "my private prompt",
    screenText: "ocr words",
    code: "sk-abcdefghijklmnopqrstuvwx",
    card: "4111 1111 1111 1111",
    steps: [{ tool: "HostComputer", durationMs: 1, hwnd: 4242, value: "typed" }],
  }) ?? "";
  for (const leak of ["my private prompt", "ocr words", "4242", "typed", "sk-abc", "4111"]) {
    expect(line).not.toContain(leak);
  }
  const row = JSON.parse(line);
  expect(row.runId).toBe(runId);
  expect(row.steps[0]).toEqual({ tool: "HostComputer", durationMs: 1 });
});

test("an oversize record keeps a bounded summary", () => {
  const steps = Array.from({ length: 800 }, () => ({ tool: "HostComputer", durationMs: 100, outcome: "ok" }));
  const line = perfLogLine({ runId: "big", totalMs: 5, stages: { wall_ms: { count: 800 } }, steps }) ?? "";
  expect(line.length).toBeLessThanOrEqual(32_000);
  const row = JSON.parse(line);
  expect(row).toMatchObject({ runId: "big", totalMs: 5, truncated: true, stages: { wall_ms: { count: 800 } } });
  expect(row.steps.length + row.droppedDetails).toBe(800);
});

test("anything but a record is ignored", () => {
  expect(perfLogLine(null)).toBeNull();
  expect(perfLogLine([])).toBeNull();
  expect(perfLogLine("x")).toBeNull();
});
