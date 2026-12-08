/**
 * I4 — Per-run telemetry JSON for Computer-use evals and live runs.
 * Writes under packages/tools/eval-runs/ (or AGENTOS_TELEMETRY_DIR).
 * Feature toggles for A1/B2/D1/E1 live on the same record.
 */

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export type GroundingSource = "a11y" | "visual" | "ocr" | "uia" | "coordinate" | "cache" | "unknown";
export type ValidatorVerdict = "DONE" | "NOT_DONE" | "BLOCKED" | "SKIPPED";
export type FailureClass =
  | "none"
  | "stale_ref"
  | "occluded"
  | "auth_required"
  | "loop"
  | "expect_miss"
  | "timeout"
  | "nav_blocked"
  | "injection"
  | "budget"
  | "unknown";

export interface FeatureFlags {
  /** A1 change observation after each Computer action. */
  A1_changeObs: boolean;
  /** B2 independent Validator. */
  B2_validator: boolean;
  /** D1 workflow induction / AWM-lite. */
  D1_awm: boolean;
  /** E1 action cache. */
  E1_cache: boolean;
}

export const DEFAULT_FEATURE_FLAGS: FeatureFlags = {
  A1_changeObs: envFlag("AGENTOS_A1_CHANGE_OBS", true),
  B2_validator: envFlag("AGENTOS_B2_VALIDATOR", true),
  D1_awm: envFlag("AGENTOS_D1_AWM", true),
  E1_cache: envFlag("AGENTOS_E1_CACHE", true),
};

export interface TelemetryStep {
  index: number;
  action: string;
  ok: boolean;
  verified?: boolean;
  grounding?: GroundingSource;
  validator?: ValidatorVerdict;
  failureClass?: FailureClass;
  tokensIn?: number;
  tokensOut?: number;
  costUsd?: number;
  ms?: number;
  cacheHit?: boolean;
  changeObservation?: string;
  url?: string;
}

export interface RunTelemetry {
  runId: string;
  startedAt: string;
  endedAt?: string;
  task?: string;
  site?: string;
  steps: TelemetryStep[];
  totals: {
    steps: number;
    tokensIn: number;
    tokensOut: number;
    costUsd: number;
    ms: number;
    handoffs: number;
    cacheHits: number;
    validatorDone: number;
    validatorNotDone: number;
    validatorBlocked: number;
  };
  failureClass: FailureClass;
  flags: FeatureFlags;
  pass?: boolean;
  notes?: string[];
}

function envFlag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return raw === "1" || raw.toLowerCase() === "true";
}

export function createRunTelemetry(
  runId: string,
  opts?: { task?: string; site?: string; flags?: Partial<FeatureFlags> },
): RunTelemetry {
  return {
    runId,
    startedAt: new Date().toISOString(),
    task: opts?.task,
    site: opts?.site,
    steps: [],
    totals: {
      steps: 0,
      tokensIn: 0,
      tokensOut: 0,
      costUsd: 0,
      ms: 0,
      handoffs: 0,
      cacheHits: 0,
      validatorDone: 0,
      validatorNotDone: 0,
      validatorBlocked: 0,
    },
    failureClass: "none",
    flags: { ...DEFAULT_FEATURE_FLAGS, ...opts?.flags },
    notes: [],
  };
}

export function recordStep(run: RunTelemetry, step: Omit<TelemetryStep, "index">): TelemetryStep {
  const row: TelemetryStep = { ...step, index: run.steps.length };
  run.steps.push(row);
  run.totals.steps = run.steps.length;
  run.totals.tokensIn += step.tokensIn ?? 0;
  run.totals.tokensOut += step.tokensOut ?? 0;
  run.totals.costUsd += step.costUsd ?? 0;
  run.totals.ms += step.ms ?? 0;
  if (step.cacheHit) run.totals.cacheHits += 1;
  if (step.validator === "DONE") run.totals.validatorDone += 1;
  if (step.validator === "NOT_DONE") run.totals.validatorNotDone += 1;
  if (step.validator === "BLOCKED") run.totals.validatorBlocked += 1;
  if (step.failureClass && step.failureClass !== "none") run.failureClass = step.failureClass;
  return row;
}

export function recordHandoff(run: RunTelemetry, note?: string): void {
  run.totals.handoffs += 1;
  if (note) run.notes?.push(note);
}

export function finishRun(run: RunTelemetry, pass?: boolean): RunTelemetry {
  run.endedAt = new Date().toISOString();
  if (pass !== undefined) run.pass = pass;
  return run;
}

/** Resolve write directory: AGENTOS_TELEMETRY_DIR, else packages/tools/eval-runs. */
export function telemetryDir(): string {
  const fromEnv = process.env.AGENTOS_TELEMETRY_DIR?.trim();
  if (fromEnv) return fromEnv;
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    return join(here, "..", "eval-runs");
  } catch {
    return join(process.cwd(), "packages", "tools", "eval-runs");
  }
}

export function writeRunTelemetry(run: RunTelemetry, dir = telemetryDir()): string {
  mkdirSync(dir, { recursive: true });
  const safe = run.runId.replace(/[^\w.-]+/g, "_").slice(0, 80);
  const path = join(dir, `${safe}.json`);
  writeFileSync(path, `${JSON.stringify(run, null, 2)}\n`, "utf8");
  return path;
}

export function readRunTelemetry(path: string): RunTelemetry {
  return JSON.parse(readFileSync(path, "utf8")) as RunTelemetry;
}

export function digestA11y(outline: string): string {
  return createHash("sha256").update(outline.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16);
}

export function loopKey(url: string, a11yDigest: string, actionSig: string): string {
  return createHash("sha256")
    .update(`${url.trim()}\n${a11yDigest}\n${actionSig}`)
    .digest("hex")
    .slice(0, 24);
}

export function baselineTable(runs: readonly RunTelemetry[]): string {
  const header =
    "| runId | task | steps | tokens | costUsd | pass | failure | cacheHits | validatorDone |\n|---|---|---:|---:|---:|---|---|---:|---:|";
  const rows = runs.map((r) => {
    const tokens = r.totals.tokensIn + r.totals.tokensOut;
    return `| ${r.runId} | ${(r.task ?? "").slice(0, 40)} | ${r.totals.steps} | ${tokens} | ${r.totals.costUsd.toFixed(4)} | ${r.pass ?? ""} | ${r.failureClass} | ${r.totals.cacheHits} | ${r.totals.validatorDone} |`;
  });
  return [header, ...rows].join("\n");
}

export function writeBaselineTable(runs: readonly RunTelemetry[], dir = telemetryDir()): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "baseline.md");
  const body = `# CU eval baseline\n\nGenerated ${new Date().toISOString()}\n\n${baselineTable(runs)}\n`;
  writeFileSync(path, body, "utf8");
  return path;
}

export function telemetryExists(path: string): boolean {
  return existsSync(path);
}
