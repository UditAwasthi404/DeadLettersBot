import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportDlbTrace, importDlbTrace, replayTrace, scanTraceForSecrets } from "./dlbtrace.ts";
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
