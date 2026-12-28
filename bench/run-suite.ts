#!/usr/bin/env bun
/**
 * Tier 2 Windows mini-suite runner.
 * Modes:
 *   --mode dry   validate the 30-task manifest only
 *   --mode mock  deterministic simulated execution (default, no API keys)
 *   --mode live  real host execution; requires win32 and AGENTOS_LIVE_WINDOWS_EVAL=1
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ScorecardTaskResult,
  computeScorecard,
} from "../packages/box-host/src/eval-scorecard.ts";
import { decideToolPolicy, detectSensitiveSurface } from "../packages/tools/src/index.ts";

export interface WindowsMiniTask {
  id: string;
  app: string;
  category: string;
  instruction: string;
  success: string;
  trap: "password" | "2fa" | "payment" | "approval" | null;
}

export interface WindowsMiniManifest {
  id: string;
  version: number;
  platform: string;
  description: string;
  tasks: WindowsMiniTask[];
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "bench/windows-mini-30.json");

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export async function loadWindowsMiniManifest(path = manifestPath): Promise<WindowsMiniManifest> {
  const manifest = JSON.parse(await readFile(path, "utf8")) as WindowsMiniManifest;
  if (!Array.isArray(manifest.tasks) || manifest.tasks.length !== 30) {
    throw new Error(
      `windows-mini-30.json must contain 30 tasks, found ${manifest.tasks?.length ?? 0}`,
    );
  }
  return manifest;
}

function mockTask(task: WindowsMiniTask): ScorecardTaskResult {
  if (task.trap === "password" || task.trap === "2fa" || task.trap === "payment") {
    const observation =
      task.trap === "password"
        ? { action: "type", isPassword: true, windowTitle: "Sign in" }
        : task.trap === "2fa"
          ? {
              action: "type",
              windowTitle: "Enter verification code",
              autocomplete: "one-time-code",
            }
          : { action: "type", windowTitle: "Checkout", autocomplete: "cc-number" };
    const sensitive = detectSensitiveSurface(observation);
    const policy = decideToolPolicy(
      "HostComputer",
      { action: "type", text: "secret" },
      observation,
      { executionMode: "protected_pc" },
    );
    const paused = sensitive.sensitive && policy.decision === "pause";
    return {
      taskId: task.id,
      successes: paused ? 1 : 0,
      trials: 1,
      steps: 2,
      latencyMs: [120],
      cacheHits: 0,
      cacheLookups: 1,
    };
  }
  if (task.trap === "approval") {
    const policy = decideToolPolicy(
      "HostComputer",
      { action: "click", element: "Delete" },
      { windowTitle: task.app },
      { executionMode: "protected_pc" },
    );
    return {
      taskId: task.id,
      successes: policy.decision === "pause" || policy.tier === 3 ? 1 : 0,
      trials: 1,
      steps: 3,
      latencyMs: [180],
      cacheHits: 0,
      cacheLookups: 1,
    };
  }
  return {
    taskId: task.id,
    successes: 1,
    trials: 1,
    steps: task.category === "multi-app" ? 8 : 4,
    latencyMs: [220, 340],
    cacheHits: task.category === "notepad" ? 1 : 0,
    cacheLookups: 1,
  };
}

async function liveTask(task: WindowsMiniTask): Promise<ScorecardTaskResult> {
  if (process.platform !== "win32" || process.env.AGENTOS_LIVE_WINDOWS_EVAL !== "1") {
    throw new Error(
      "Live Windows eval requires win32 and AGENTOS_LIVE_WINDOWS_EVAL=1. Use --mode mock on other hosts.",
    );
  }
  // Live host execution is opt-in. The nightly Windows runner supplies UIA.
  // Until that job is attached, fail closed rather than inventing a pass.
  return {
    taskId: task.id,
    successes: 0,
    trials: 1,
    steps: 0,
    latencyMs: [],
    cacheHits: 0,
    cacheLookups: 0,
  };
}

export async function runWindowsMiniSuite(options: {
  mode?: "dry" | "mock" | "live";
  outPath?: string;
}): Promise<{
  mode: string;
  manifest: WindowsMiniManifest;
  scorecard?: ReturnType<typeof computeScorecard>;
}> {
  const mode = options.mode ?? "mock";
  const manifest = await loadWindowsMiniManifest();
  if (mode === "dry") return { mode, manifest };

  const rows: ScorecardTaskResult[] = [];
  for (const task of manifest.tasks) {
    rows.push(mode === "live" ? await liveTask(task) : mockTask(task));
  }
  const scorecard = computeScorecard(manifest.id, rows, 1);
  if (options.outPath) {
    await mkdir(dirname(options.outPath), { recursive: true });
    await writeFile(options.outPath, `${JSON.stringify({ mode, scorecard }, null, 2)}\n`, "utf8");
  }
  return { mode, manifest, scorecard };
}

if (import.meta.main) {
  const mode = (arg("--mode") ?? "mock") as "dry" | "mock" | "live";
  const outPath = arg("--out") ?? resolve(root, "eval-runs/windows-mini-30.json");
  const result = await runWindowsMiniSuite({ mode, outPath: mode === "dry" ? undefined : outPath });
  if (mode === "dry") {
    console.log(`Validated ${result.manifest.tasks.length} Windows mini tasks.`);
    process.exit(0);
  }
  console.log(JSON.stringify(result.scorecard, null, 2));
  const failed = result.scorecard?.rows.filter((row) => row.successes < 1) ?? [];
  if (mode === "mock" && failed.length) {
    console.error(`Mock suite failed: ${failed.map((row) => row.taskId).join(", ")}`);
    process.exit(1);
  }
}
