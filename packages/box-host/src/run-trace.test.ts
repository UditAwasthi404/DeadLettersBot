import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RunTrace, appendRunLog } from "./run-trace.ts";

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
