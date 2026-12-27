#!/usr/bin/env bun
/**
 * Deterministic CI Benchmark Gate (Phase 5.3).
 *
 * Runs `n = 3` trials (`k = 3`) across offline eval fixtures, computes final-state
 * `pass@1`, exact combinatorial `pass^3` (`C(c, 3) / C(3, 3)`), and cached-token-adjusted
 * USD cost per successful task, writing `eval-runs/ci-benchmark-summary.json` and
 * `$GITHUB_STEP_SUMMARY`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatBenchmarkMarkdown,
  runFixtureBenchmarkSuite,
} from "../packages/box-host/src/eval-benchmark.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixturesDir = join(root, "packages/box-host/fixtures/eval");
const outDir = join(root, "eval-runs");
const minPassPower3 = Number(process.env.BENCH_MIN_PASS_POWER_3 ?? 0.8);
const maxCostPerSuccessUsd = Number(process.env.BENCH_MAX_COST_PER_SUCCESS_USD ?? 0.25);

process.env.INFERENCE_MOCK = "1";
mkdirSync(outDir, { recursive: true });

const summary = await runFixtureBenchmarkSuite(fixturesDir, {
  trials: 3,
  k: 3,
  providerId: "xai",
});

const outPath = join(outDir, "ci-benchmark-summary.json");
writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

const markdown = formatBenchmarkMarkdown(summary);
console.log(markdown);

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, "utf8");
}

if (summary.passPowerK < minPassPower3) {
  console.error(
    `Benchmark gate failed: pass^${summary.k} ${(summary.passPowerK * 100).toFixed(1)}% < floor ${(minPassPower3 * 100).toFixed(1)}%`,
  );
  process.exit(1);
}

if (summary.costPerSuccessUsd > maxCostPerSuccessUsd) {
  console.error(
    `Benchmark gate failed: cost/success $${summary.costPerSuccessUsd.toFixed(6)} > ceiling $${maxCostPerSuccessUsd.toFixed(6)}`,
  );
  process.exit(1);
}
