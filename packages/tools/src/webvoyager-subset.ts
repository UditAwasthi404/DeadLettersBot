/**
 * I1 stub — WebVoyager subset harness: 5 sites × ~10 tasks (here: 5 sites × 2 = 10).
 * Reuses WEBVOYAGER_TASKS; patch file checked in; pass@1 / steps / cost table via I4.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  WEBVOYAGER_TASKS,
  judgeWebVoyagerTask,
  type WebVoyagerTask,
  type WebVoyagerEvidence,
  type WebVoyagerVerdict,
} from "./webvoyager-bench.ts";
import {
  createRunTelemetry,
  finishRun,
  recordStep,
  writeRunTelemetry,
  writeBaselineTable,
  type RunTelemetry,
  telemetryDir,
} from "./run-telemetry.ts";

/** Sites for the Phase 0 subset baseline (5 sites). */
export const SUBSET_SITES = ["Wikipedia", "arXiv", "GitHub", "BBC", "MDN"] as const;

export type SubsetSite = (typeof SUBSET_SITES)[number];

/** ~10 tasks: first two per subset site from the full bench list. */
export function webVoyagerSubset(tasks: readonly WebVoyagerTask[] = WEBVOYAGER_TASKS): WebVoyagerTask[] {
  const out: WebVoyagerTask[] = [];
  for (const site of SUBSET_SITES) {
    const hits = tasks.filter((t) => t.site === site).slice(0, 2);
    out.push(...hits);
  }
  return out;
}

export const WEBVOYAGER_SUBSET_TASKS = webVoyagerSubset();

export interface SubsetPatchEntry {
  id: string;
  site: string;
  startUrl: string;
  instruction: string;
  success: string;
  /** Optional fixed answer for offline / dry baseline (no live browse). */
  patchAnswer?: string;
}

/** Checked-in patch: task ids + optional golden answers for dry scoring. */
export function buildSubsetPatch(
  tasks: readonly WebVoyagerTask[] = WEBVOYAGER_SUBSET_TASKS,
): SubsetPatchEntry[] {
  const goldens: Record<string, string> = {
    wv01: "Python is a high-level",
    wv02: "1815",
    wv03: "paper",
    wv04: "WebVoyager",
    wv05: "Playwright",
    wv06: "MIT",
    wv07: "headline",
    wv08: "headline",
    wv09: "date",
    wv10: "MutationObserver",
  };
  return tasks.map((t) => ({
    id: t.id,
    site: t.site,
    startUrl: t.startUrl,
    instruction: t.instruction,
    success: t.success,
    ...(goldens[t.id] ? { patchAnswer: goldens[t.id] } : {}),
  }));
}

export function subsetPatchPath(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return join(here, "..", "eval-runs", "webvoyager-subset.patch.json");
  } catch {
    return join(process.cwd(), "packages", "tools", "eval-runs", "webvoyager-subset.patch.json");
  }
}

export function writeSubsetPatch(
  entries: readonly SubsetPatchEntry[] = buildSubsetPatch(),
  path = subsetPatchPath(),
): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  return path;
}

export function readSubsetPatch(path = subsetPatchPath()): SubsetPatchEntry[] {
  return JSON.parse(readFileSync(path, "utf8")) as SubsetPatchEntry[];
}

export interface SubsetRunRow {
  id: string;
  site: string;
  pass: boolean;
  steps: number;
  costUsd: number;
  reason: string;
}

/**
 * Dry baseline: score patch answers against success criteria with a simple
 * keyword judge (no browser, no LLM). Produces I4 telemetry + baseline.md.
 */
export function runSubsetBaselineDry(
  patch: readonly SubsetPatchEntry[] = buildSubsetPatch(),
): { rows: SubsetRunRow[]; runs: RunTelemetry[]; tablePath: string; patchPath: string } {
  const runs: RunTelemetry[] = [];
  const rows: SubsetRunRow[] = [];
  const dir = telemetryDir();
  mkdirSync(dir, { recursive: true });
  const patchPath = writeSubsetPatch(patch);

  for (const entry of patch) {
    const run = createRunTelemetry(`wv-subset-${entry.id}`, {
      task: entry.instruction,
      site: entry.site,
    });
    const answer = entry.patchAnswer ?? "";
    const pass = Boolean(answer) && softMatch(answer, entry.success);
    recordStep(run, {
      action: "dry_judge",
      ok: pass,
      verified: pass,
      grounding: "a11y",
      validator: pass ? "DONE" : "NOT_DONE",
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      ms: 1,
    });
    finishRun(run, pass);
    writeRunTelemetry(run, dir);
    runs.push(run);
    rows.push({
      id: entry.id,
      site: entry.site,
      pass,
      steps: run.totals.steps,
      costUsd: run.totals.costUsd,
      reason: pass ? "patch answer matched success keywords" : "no/weak patch answer",
    });
  }

  const tablePath = writeBaselineTable(runs, dir);
  const summaryPath = join(dir, "webvoyager-subset-summary.md");
  const passAt1 = rows.filter((r) => r.pass).length;
  const summary = [
    `# WebVoyager subset baseline (dry)`,
    ``,
    `Generated ${new Date().toISOString()}`,
    ``,
    `pass@1: ${passAt1}/${rows.length}`,
    `mean steps: ${(rows.reduce((s, r) => s + r.steps, 0) / Math.max(1, rows.length)).toFixed(2)}`,
    `mean costUsd: ${(rows.reduce((s, r) => s + r.costUsd, 0) / Math.max(1, rows.length)).toFixed(4)}`,
    ``,
    `| id | site | pass | steps | costUsd | reason |`,
    `|---|---|---|---:|---:|---|`,
    ...rows.map(
      (r) =>
        `| ${r.id} | ${r.site} | ${r.pass} | ${r.steps} | ${r.costUsd.toFixed(4)} | ${r.reason} |`,
    ),
    ``,
  ].join("\n");
  writeFileSync(summaryPath, summary, "utf8");

  return { rows, runs, tablePath, patchPath };
}

function softMatch(answer: string, success: string): boolean {
  const a = answer.toLowerCase();
  const keys = success
    .toLowerCase()
    .replace(/[^a-z0-9.\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  if (!keys.length) return a.length > 0;
  const hits = keys.filter((k) => a.includes(k)).length;
  return hits >= Math.min(2, keys.length) || keys.some((k) => a.includes(k) && k.length >= 6);
}

/** Live path: caller supplies browse+answer; we judge and log. */
export async function scoreSubsetTask(
  task: WebVoyagerTask,
  evidence: WebVoyagerEvidence,
  ask: (prompt: string) => Promise<string>,
  opts?: { steps?: number; costUsd?: number },
): Promise<{ verdict: WebVoyagerVerdict; run: RunTelemetry; path: string }> {
  const verdict = await judgeWebVoyagerTask(task, evidence, ask);
  const run = createRunTelemetry(`wv-live-${task.id}`, {
    task: task.instruction,
    site: task.site,
  });
  recordStep(run, {
    action: "judge",
    ok: verdict.success,
    verified: verdict.success,
    grounding: "a11y",
    validator: verdict.success ? "DONE" : "NOT_DONE",
    costUsd: opts?.costUsd ?? 0,
    ms: 0,
  });
  for (let i = 1; i < (opts?.steps ?? 1); i++) {
    recordStep(run, { action: "step", ok: true, costUsd: 0 });
  }
  finishRun(run, verdict.success);
  const path = writeRunTelemetry(run);
  return { verdict, run, path };
}

export function subsetPatchExists(): boolean {
  return existsSync(subsetPatchPath());
}
