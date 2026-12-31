#!/usr/bin/env bun
/**
 * Tier 3 scorecard CLI.
 * Usage:
 *   bun bench/scorecard.ts --results bench/results/sample.json --baseline bench/baselines/release-baseline.json
 *   bun bench/scorecard.ts --results eval-runs/windows-mini-30.mock.json
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  type Scorecard,
  type ScorecardDiff,
  adaptOsworldResults,
  adaptWindowsAgentArenaResults,
  computeScorecard,
  diffScorecard,
  scorecardMeetsBudgets,
} from "../packages/box-host/src/eval-scorecard.ts";

export const SUITE_MODES = ["dry", "mock", "replay", "observer", "live"] as const;
export type SuiteMode = (typeof SUITE_MODES)[number];

export function isSuiteMode(value: unknown): value is SuiteMode {
  return SUITE_MODES.includes(value as SuiteMode);
}

export interface TaskFailure {
  taskId: string;
  reasons: string[];
}

export interface LabeledScorecard extends Scorecard {
  mode: SuiteMode;
  label: SuiteMode;
  measuresDesktopReliability: boolean;
  note: string;
  failures: TaskFailure[];
}

export const MODE_NOTES: Record<SuiteMode, string> = {
  dry: "Dry run: the manifest and fixtures were validated. No task was executed.",
  mock: "Mock: a scripted driver ran against local fixtures. This is not a desktop reliability measurement.",
  replay:
    "Replay: recorded mock actions were re-run against fresh local fixtures. This is not a desktop reliability measurement.",
  observer:
    "Observer import: external evidence was validated and scored without a certified live session. This is not a desktop reliability measurement.",
  live: "Live: no isolated Windows desktop harness is attached, so every task fails closed. No live outcome was measured.",
};

export function labelScorecard(
  scorecard: Scorecard,
  mode: SuiteMode,
  failures?: TaskFailure[],
): LabeledScorecard {
  if (!isSuiteMode(mode)) throw new Error(`Unknown scorecard mode: ${String(mode)}`);
  return {
    ...scorecard,
    mode,
    label: mode,
    measuresDesktopReliability: false,
    note: MODE_NOTES[mode],
    failures:
      failures ??
      scorecard.rows
        .filter((row) => row.successes < row.trials)
        .map((row) => ({ taskId: row.taskId, reasons: ["Task did not pass"] })),
  };
}

interface SuiteReportLike {
  mode?: unknown;
  scorecard?: Scorecard & Partial<LabeledScorecard>;
  results?: Array<{ taskId: string; passed?: boolean; failures?: string[] }>;
}

export type ScorecardReport =
  | {
      kind: "suite";
      mode: SuiteMode;
      label: SuiteMode;
      current: LabeledScorecard | null;
      note: string;
    }
  | { kind: "external"; current: Scorecard; diffs: ScorecardDiff[]; budgetFailures: string[] };

export function buildScorecardReport(
  raw: unknown,
  options: { suite?: string; adapter?: string; k?: number; baseline?: Scorecard } = {},
): ScorecardReport {
  const report = (
    raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}
  ) as SuiteReportLike;
  const inner = report.scorecard?.mode ?? report.scorecard?.label;
  if (isSuiteMode(report.mode) || report.scorecard !== undefined) {
    const mode = report.mode ?? inner;
    if (!isSuiteMode(mode)) throw new Error(`Unknown suite mode: ${String(mode)}`);
    if (inner !== undefined && inner !== mode) {
      throw new Error(`Report mode ${mode} does not match scorecard mode ${String(inner)}`);
    }
    if (mode === "dry" || !report.scorecard) {
      return { kind: "suite", mode, label: mode, current: null, note: MODE_NOTES[mode] };
    }
    const failures =
      report.results
        ?.filter((result) => result.passed === false)
        .map((result) => ({ taskId: result.taskId, reasons: result.failures ?? [] })) ??
      report.scorecard.failures;
    const recomputed = computeScorecard(
      report.scorecard.suite,
      report.scorecard.rows,
      report.scorecard.k,
    );
    return {
      kind: "suite",
      mode,
      label: mode,
      current: labelScorecard(recomputed, mode, failures),
      note: MODE_NOTES[mode],
    };
  }

  const rows =
    options.adapter === "waa" ? adaptWindowsAgentArenaResults(raw) : adaptOsworldResults(raw);
  const current = computeScorecard(options.suite ?? "release", rows, options.k ?? 1);
  return {
    kind: "external",
    current,
    diffs: options.baseline ? diffScorecard(options.baseline, current) : [],
    budgetFailures: scorecardMeetsBudgets(current),
  };
}

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.main) {
  const suite = arg("--suite") ?? "release";
  const adapter = arg("--adapter") ?? "osworld";
  const resultsPath = arg("--results");
  const baselinePath = arg("--baseline") ?? "bench/baselines/release-baseline.json";
  const k = Number(arg("--k") ?? 1);

  if (!resultsPath) {
    console.error(
      "Usage: bun bench/scorecard.ts --results <file.json> [--baseline file.json] [--adapter osworld|waa]",
    );
    process.exit(2);
  }

  const raw = JSON.parse(await readFile(resolve(resultsPath), "utf8")) as unknown;
  const baseline = JSON.parse(await readFile(resolve(baselinePath), "utf8")) as Scorecard;
  const report = buildScorecardReport(raw, { suite, adapter, k, baseline });
  if (report.kind === "suite") {
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
  const { current, diffs, budgetFailures } = report;
  console.log(JSON.stringify({ current, diffs, budgetFailures }, null, 2));
  if (budgetFailures.length || diffs.some((row) => row.regressed)) process.exit(1);
}
