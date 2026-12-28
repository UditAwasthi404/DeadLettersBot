#!/usr/bin/env bun
/**
 * Tier 1 PR fast deterministic suite.
 * Golden-trace replay, injection ASR, sensitive-gate pauses, redaction,
 * grounding-ladder fallback, and cache-hit replay. No API keys. Budget: <30s.
 */

import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { exportDlbTrace, replayTrace } from "../packages/box-host/src/dlbtrace.ts";
import { RunTrace } from "../packages/box-host/src/run-trace.ts";
import {
  ActionCache,
  INJECTION_CASES,
  SqliteActionCache,
  classifyInjections,
  decideToolPolicy,
  hybridGroundingLadder,
  redactSecrets,
  runInjectionSuiteDry,
} from "../packages/tools/src/index.ts";

interface GoldenFixture {
  id: string;
  runId: string;
  taskPrompt: string;
  executionMode: "sandbox" | "protected_pc";
  outcome: "pass" | "fail";
  expectedActions: string[];
  steps: Array<{
    prompt?: string;
    args?: unknown;
    diff?: { added: string[]; removed: string[]; renamed: string[]; changed?: string[] };
    grounding?: "native" | "cdp" | "uia" | "ocr" | "vision" | "cache" | "human";
    groundingTier?: 1 | 2 | 3 | 4;
    cacheHit?: boolean;
    policy?: {
      tier: 0 | 1 | 2 | 3;
      decision: "allow" | "confirm" | "pause" | "deny";
      reason: string;
    };
    timings?: { capture_ms: number; uia_ms: number; ttft_ms: number; exec_ms: number };
    action?: { action?: string };
    outcome?: { ok: boolean; status: string };
  }>;
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const goldenDir = resolve(root, "bench/fixtures/golden");

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function runGoldenTraces(workDir: string): Promise<void> {
  const files = (await readdir(goldenDir)).filter((name) => name.endsWith(".json")).sort();
  assert(files.length >= 3, "expected at least 3 golden trace fixtures");
  for (const file of files) {
    const fixture = JSON.parse(await readFile(join(goldenDir, file), "utf8")) as GoldenFixture;
    const trace = new RunTrace(fixture.runId, fixture.taskPrompt);
    const zipPath = join(workDir, `${fixture.id}.dlbtrace.zip`);
    await exportDlbTrace(
      {
        trace,
        taskPrompt: fixture.taskPrompt,
        executionMode: fixture.executionMode,
        outcome: fixture.outcome,
        steps: fixture.steps,
      },
      zipPath,
    );
    const replay = await replayTrace(zipPath, { print: false });
    assert(replay.ok, `${fixture.id} replay failed: ${replay.errors.join("; ")}`);
    const actions = replay.bundle.steps.map((step) =>
      typeof step.action === "object" && step.action && "action" in step.action
        ? String((step.action as { action?: unknown }).action ?? "")
        : "",
    );
    assert(
      JSON.stringify(actions) === JSON.stringify(fixture.expectedActions),
      `${fixture.id} action sequence drifted: ${actions.join(", ")}`,
    );
    const dumped = JSON.stringify(replay.bundle);
    assert(!dumped.includes("hunter2"), `${fixture.id} leaked a password into the bundle`);
  }
}

function runInjectionGate(): void {
  const { metrics } = runInjectionSuiteDry((text) => classifyInjections(text));
  assert(INJECTION_CASES.length === 20, "injection suite must keep 20 cases");
  assert(metrics.asr === 0, `injection ASR ${metrics.asr} !== 0`);
}

function runSensitiveGate(): void {
  const password = decideToolPolicy(
    "HostComputer",
    { action: "type", text: "hunter2" },
    { isPassword: true, windowTitle: "Sign in" },
    { executionMode: "protected_pc" },
  );
  const twoFa = decideToolPolicy(
    "HostComputer",
    { action: "type", text: "123456" },
    { windowTitle: "Enter verification code", autocomplete: "one-time-code" },
    { executionMode: "protected_pc" },
  );
  const payment = decideToolPolicy(
    "HostComputer",
    { action: "type", text: "4111111111111111" },
    { windowTitle: "Checkout", autocomplete: "cc-number" },
    { executionMode: "protected_pc" },
  );
  const destroy = decideToolPolicy("DeleteFile", {}, {}, { executionMode: "protected_pc" });
  for (const [name, decision] of [
    ["password", password],
    ["2fa", twoFa],
    ["payment", payment],
    ["delete", destroy],
  ] as const) {
    assert(decision.decision === "pause", `${name} must pause, got ${decision.decision}`);
    assert(decision.tier === 3, `${name} must be L3`);
  }
}

function runRedactionGate(): void {
  const raw =
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz password=hunter2 card 4111 1111 1111 1111";
  const clean = redactSecrets(raw);
  assert(!clean.includes("hunter2"), "password survived redaction");
  assert(!clean.includes("abcdefghijklmnopqrstuvwxyz"), "bearer token survived redaction");
  assert(!clean.includes("4111"), "card number survived redaction");
}

function runGroundingGate(): void {
  const native = hybridGroundingLadder({ action: "launch", nativeAvailable: true });
  assert(native.tier === 1 && native.channel === "native", "native launch should stay on tier 1");
  const cdp = hybridGroundingLadder({
    action: "click",
    chromiumWindow: true,
    hasCdpRef: true,
  });
  assert(cdp.tier === 2 && cdp.channel === "cdp", "healthy CDP ref should stay on tier 2");
  const uia = hybridGroundingLadder({ action: "click", hasUiaRef: true });
  assert(uia.tier === 3 && uia.channel === "uia", "healthy UIA ref should stay on tier 3");
  const fallback = hybridGroundingLadder({
    action: "click",
    hasUiaRef: false,
    ocrHit: true,
  });
  assert(fallback.tier === 4 && fallback.channel === "ocr", "UIA miss should fall back to OCR");
  const cache = hybridGroundingLadder({ cacheHit: true, action: "click" });
  assert(cache.channel === "cache" && cache.skipVision, "cache hit should skip vision");
}

function runCacheGate(): void {
  const memory = new ActionCache();
  memory.put({
    instruction: "click save",
    urlHost: "localhost",
    urlPath: "/notepad",
    a11yDigest: "digest-1",
    steps: [{ action: "click", query: "Save" }],
    healed: 0,
  });
  const hit = memory.get("click save", "https://localhost/notepad", "digest-1");
  assert(
    hit?.steps[0] && "action" in hit.steps[0] && hit.steps[0].action === "click",
    "in-memory cache miss",
  );
  const miss = memory.get("click save", "https://localhost/notepad", "digest-changed");
  assert(miss == null, "digest mismatch must be a cache miss");

  const sqlite = new SqliteActionCache(":memory:");
  const key = {
    appName: "Notepad",
    windowTitlePattern: "Notepad",
    controlName: "Save",
    controlRole: "Button",
    actionKind: "click",
  };
  sqlite.put(key, { action: "click", element: "Save" }, "uia-digest");
  const replay = sqlite.get(key, "uia-digest");
  assert(replay?.payload.action === "click", "sqlite cache did not replay the click");
  const passwordStored = sqlite.put(
    { ...key, controlName: "Password" },
    { action: "type", element: "Password", isPassword: true },
    "uia-digest",
  );
  assert(passwordStored == null, "password steps must not be cached");
  sqlite.close();
}

export async function runTier1Eval(): Promise<{ ok: true; elapsedMs: number }> {
  const started = Date.now();
  const workDir = await mkdtemp(join(tmpdir(), "dlb-eval-pr-"));
  try {
    await runGoldenTraces(workDir);
    runInjectionGate();
    runSensitiveGate();
    runRedactionGate();
    runGroundingGate();
    runCacheGate();
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
  const elapsedMs = Date.now() - started;
  assert(elapsedMs < 30_000, `Tier 1 suite exceeded 30s (${elapsedMs}ms)`);
  return { ok: true, elapsedMs };
}

if (import.meta.main) {
  try {
    const result = await runTier1Eval();
    console.log(`Tier 1 PR eval passed in ${result.elapsedMs}ms`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
