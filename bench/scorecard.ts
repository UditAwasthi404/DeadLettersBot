#!/usr/bin/env bun
/**
 * Tier 3 scorecard CLI.
 * Usage:
 *   bun bench/scorecard.ts --results bench/results/sample.json --baseline bench/baselines/release-baseline.json
 */

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  type Scorecard,
  adaptOsworldResults,
  adaptWindowsAgentArenaResults,
  computeScorecard,
  diffScorecard,
  scorecardMeetsBudgets,
} from "../packages/box-host/src/eval-scorecard.ts";

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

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
const rows = adapter === "waa" ? adaptWindowsAgentArenaResults(raw) : adaptOsworldResults(raw);
const current = computeScorecard(suite, rows, k);
const baseline = JSON.parse(await readFile(resolve(baselinePath), "utf8")) as Scorecard;
const diffs = diffScorecard(baseline, current);
const budgetFailures = scorecardMeetsBudgets(current);

console.log(JSON.stringify({ current, diffs, budgetFailures }, null, 2));
if (budgetFailures.length || diffs.some((row) => row.regressed)) process.exit(1);
