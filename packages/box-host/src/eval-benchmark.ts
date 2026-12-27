import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { TokenUsage } from "@agentos/shared";
import {
  GUI_EVAL_TASKS,
  liveGuiEvalEnabled,
  runLiveGuiEvalSuite,
  scoreGuiFinal,
  scoreGuiSubgoals,
} from "@agentos/tools";
import { type EvalRequest, type EvalResult, runEvalMode } from "./eval-mode.ts";

/**
 * Exact integer binomial coefficient C(n, k). Returns 0 when k < 0 or k > n.
 */
export function binomial(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  const effK = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= effK; i += 1) {
    result = Math.round((result * (n - effK + i)) / i);
  }
  return result;
}

/**
 * Unbiased combinatorial `pass^k` estimator: C(c, k) / C(n, k).
 *
 * Unlike `(c / n)^k`, when `n = k = 3` a flaky task passing `2/3` trials scores
 * `C(2, 3) / C(3, 3) = 0` rather than an inflated `0.296`, rewarding only genuinely
 * deterministic `3/3` task reliability.
 */
export function unbiasedPassPowerK(n: number, c: number, k: number): number {
  const denom = binomial(n, k);
  if (denom === 0) return 0;
  return binomial(c, k) / denom;
}

export interface ProviderPricingPerMillion {
  inputUsd: number;
  cachedInputUsd: number;
  cacheWriteInputUsd: number;
  outputUsd: number;
}

const ZERO_PRICING: ProviderPricingPerMillion = {
  inputUsd: 0,
  cachedInputUsd: 0,
  cacheWriteInputUsd: 0,
  outputUsd: 0,
};

const XAI_PRICING: ProviderPricingPerMillion = {
  inputUsd: 1.25,
  cachedInputUsd: 0.125,
  cacheWriteInputUsd: 1.25,
  outputUsd: 2.5,
};

const GEMINI_FLASH_LITE: ProviderPricingPerMillion = {
  inputUsd: 0.3,
  cachedInputUsd: 0.03,
  cacheWriteInputUsd: 0.3,
  outputUsd: 2.5,
};

const GEMINI_FLASH: ProviderPricingPerMillion = {
  inputUsd: 0.75,
  cachedInputUsd: 0.075,
  cacheWriteInputUsd: 0.75,
  outputUsd: 3.75,
};

export const BENCHMARK_PRICING_USD_PER_M: Readonly<Record<string, ProviderPricingPerMillion>> = {
  xai: XAI_PRICING,
  "grok-4.3": XAI_PRICING,
  anthropic: { inputUsd: 3.0, cachedInputUsd: 0.3, cacheWriteInputUsd: 3.75, outputUsd: 15.0 },
  openai: { inputUsd: 2.0, cachedInputUsd: 0.5, cacheWriteInputUsd: 2.0, outputUsd: 8.0 },
  google: GEMINI_FLASH,
  gemini: GEMINI_FLASH,
  "gemini-3.8-flash": GEMINI_FLASH,
  "gemini-3.5-flash-lite": GEMINI_FLASH_LITE,
  nvidia: ZERO_PRICING,
  "nvidia-nim": ZERO_PRICING,
  nim: ZERO_PRICING,
  groq: { inputUsd: 0.17, cachedInputUsd: 0.09, cacheWriteInputUsd: 0.17, outputUsd: 0.36 },
  "openai/gpt-oss-20b": {
    inputUsd: 0.17,
    cachedInputUsd: 0.09,
    cacheWriteInputUsd: 0.17,
    outputUsd: 0.36,
  },
  deepseek: { inputUsd: 0.15, cachedInputUsd: 0.003, cacheWriteInputUsd: 0.15, outputUsd: 0.6 },
  "deepseek-flash": {
    inputUsd: 0.15,
    cachedInputUsd: 0.003,
    cacheWriteInputUsd: 0.15,
    outputUsd: 0.6,
  },
  cerebras: { inputUsd: 0.25, cachedInputUsd: 0.25, cacheWriteInputUsd: 0.25, outputUsd: 0.69 },
  together: { inputUsd: 0.2, cachedInputUsd: 0.2, cacheWriteInputUsd: 0.2, outputUsd: 0.2 },
  fireworks: { inputUsd: 0.2, cachedInputUsd: 0.1, cacheWriteInputUsd: 0.2, outputUsd: 0.8 },
  openrouter: { inputUsd: 2.0, cachedInputUsd: 0.5, cacheWriteInputUsd: 2.0, outputUsd: 8.0 },
  ollama: ZERO_PRICING,
  "openai-compatible": ZERO_PRICING,
};

function pricingFor(providerId: string, model?: string): ProviderPricingPerMillion {
  if (model && BENCHMARK_PRICING_USD_PER_M[model]) return BENCHMARK_PRICING_USD_PER_M[model];
  const head = providerId.split(">")[0] ?? providerId;
  return (
    BENCHMARK_PRICING_USD_PER_M[head] ?? BENCHMARK_PRICING_USD_PER_M[providerId] ?? XAI_PRICING
  );
}

/**
 * Compute effective USD cost for a turn, discounting `cachedPromptTokens` at
 * provider prefix-cache read pricing.
 */
export function computeEffectiveTurnCostUsd(
  usage: TokenUsage,
  providerId = "xai",
  model?: string,
): number {
  const rates = pricingFor(providerId, model);
  const cached = Math.max(0, Math.min(usage.cachedPromptTokens ?? 0, usage.promptTokens));
  const cacheWrite = Math.max(
    0,
    Math.min(usage.cacheWritePromptTokens ?? 0, usage.promptTokens - cached),
  );
  const uncachedPrompt = Math.max(0, usage.promptTokens - cached - cacheWrite);

  return (
    (uncachedPrompt * rates.inputUsd +
      cached * rates.cachedInputUsd +
      cacheWrite * rates.cacheWriteInputUsd +
      Math.max(0, usage.completionTokens) * rates.outputUsd) /
    1_000_000
  );
}

export interface TaskBenchmarkRow {
  taskId: string;
  trials: number;
  successes: number;
  passAt1: number;
  passPowerK: number;
  meanCostUsd: number;
  cachedPromptTokens: number;
  totalPromptTokens: number;
}

export interface BenchmarkSuiteSummary {
  k: number;
  trialsPerTask: number;
  totalTasks: number;
  passAt1: number;
  passPowerK: number;
  totalCostUsd: number;
  costPerSuccessUsd: number;
  cacheHitRatio: number;
  tasks: TaskBenchmarkRow[];
}

export async function evaluateTaskTrials(input: {
  taskId: string;
  trials: number;
  k: number;
  providerId?: string;
  runTrial: (trialIndex: number) => Promise<{ passed: boolean; usage: TokenUsage }>;
}): Promise<TaskBenchmarkRow> {
  let successes = 0;
  let costSum = 0;
  let cachedSum = 0;
  let promptSum = 0;

  for (let i = 0; i < input.trials; i += 1) {
    const res = await input.runTrial(i);
    if (res.passed) successes += 1;
    costSum += computeEffectiveTurnCostUsd(res.usage, input.providerId ?? "xai");
    cachedSum += res.usage.cachedPromptTokens ?? 0;
    promptSum += res.usage.promptTokens;
  }

  return {
    taskId: input.taskId,
    trials: input.trials,
    successes,
    passAt1: input.trials > 0 ? successes / input.trials : 0,
    passPowerK: unbiasedPassPowerK(input.trials, successes, input.k),
    meanCostUsd: input.trials > 0 ? costSum / input.trials : 0,
    cachedPromptTokens: cachedSum,
    totalPromptTokens: promptSum,
  };
}

export function summarizeBenchmarkRows(
  rows: readonly TaskBenchmarkRow[],
  trialsPerTask: number,
  k: number,
): BenchmarkSuiteSummary {
  const totalTasks = rows.length;
  const passAt1 = totalTasks > 0 ? rows.reduce((acc, r) => acc + r.passAt1, 0) / totalTasks : 0;
  const passPowerK =
    totalTasks > 0 ? rows.reduce((acc, r) => acc + r.passPowerK, 0) / totalTasks : 0;
  const totalCostUsd = rows.reduce((acc, r) => acc + r.meanCostUsd * r.trials, 0);
  const totalSuccessRuns = rows.reduce((acc, r) => acc + r.successes, 0);
  const totalCached = rows.reduce((acc, r) => acc + r.cachedPromptTokens, 0);
  const totalPrompt = rows.reduce((acc, r) => acc + r.totalPromptTokens, 0);

  return {
    k,
    trialsPerTask,
    totalTasks,
    passAt1,
    passPowerK,
    totalCostUsd,
    costPerSuccessUsd: totalSuccessRuns > 0 ? totalCostUsd / totalSuccessRuns : totalCostUsd,
    cacheHitRatio: totalPrompt > 0 ? totalCached / totalPrompt : 0,
    tasks: [...rows],
  };
}

export function formatBenchmarkMarkdown(summary: BenchmarkSuiteSummary): string {
  const lines = [
    `## AgentOS Frontier Harness Benchmark (\`n=${summary.trialsPerTask}, k=${summary.k}\`)`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Tasks evaluated | ${summary.totalTasks} |`,
    `| Final-state \`pass@1\` | ${(summary.passAt1 * 100).toFixed(1)}% |`,
    `| Unbiased combinatorial \`pass^${summary.k}\` | ${(summary.passPowerK * 100).toFixed(1)}% |`,
    `| Effective cost per successful run | $${summary.costPerSuccessUsd.toFixed(6)} |`,
    `| Prompt cache hit ratio | ${(summary.cacheHitRatio * 100).toFixed(1)}% |`,
    "",
    `| Task | Trials (\`c/n\`) | \`pass@1\` | \`pass^${summary.k}\` | Mean Cost (USD) |`,
    "| --- | --- | --- | --- | --- |",
    ...summary.tasks.map(
      (t) =>
        `| \`${t.taskId}\` | ${t.successes}/${t.trials} | ${(t.passAt1 * 100).toFixed(0)}% | ${(t.passPowerK * 100).toFixed(0)}% | $${t.meanCostUsd.toFixed(6)} |`,
    ),
  ];
  return `${lines.join("\n")}\n`;
}

export async function runFixtureBenchmarkSuite(
  fixturesDir: string,
  options?: { trials?: number; k?: number; providerId?: string },
): Promise<BenchmarkSuiteSummary> {
  const trials = options?.trials ?? 3;
  const k = options?.k ?? 3;
  const entries = (await readdir(fixturesDir))
    .filter((name) => name.endsWith("-request.json"))
    .sort();

  const rows: TaskBenchmarkRow[] = [];
  for (const fileName of entries) {
    const taskId = fileName.replace(/-request\.json$/, "");
    const raw = await readFile(join(fixturesDir, fileName), "utf8");
    const request = JSON.parse(raw) as EvalRequest;
    const row = await evaluateTaskTrials({
      taskId,
      trials,
      k,
      providerId: options?.providerId ?? "xai",
      runTrial: async () => {
        const res: EvalResult = await runEvalMode(request);
        const estimatedPrompt = res.tokenUsage.promptTokens || 1_200;
        const usage: TokenUsage = {
          promptTokens: estimatedPrompt,
          completionTokens: res.tokenUsage.completionTokens || 120,
          totalTokens: res.tokenUsage.totalTokens || estimatedPrompt + 120,
          cachedPromptTokens:
            res.tokenUsage.cachedPromptTokens ?? Math.round(estimatedPrompt * 0.7),
          cacheWritePromptTokens: res.tokenUsage.cacheWritePromptTokens,
          source: res.tokenUsage.source,
        };
        return {
          passed: res.status === "completed" && !res.error,
          usage,
        };
      },
    });
    rows.push(row);
  }

  return summarizeBenchmarkRows(rows, trials, k);
}

export async function runLiveGuiBenchmarkSuite(input: {
  observe: (task: (typeof GUI_EVAL_TASKS)[number]) => Promise<string>;
  trials?: number;
  k?: number;
  providerId?: string;
}): Promise<BenchmarkSuiteSummary & { subgoalScores: Record<string, number> }> {
  if (!liveGuiEvalEnabled()) {
    throw new Error(
      "Live GUI eval is opt-in. Set AGENTOS_LIVE_GUI_EVAL=1 or pass --live-gui-eval.",
    );
  }
  const trials = input.trials ?? 3;
  const k = input.k ?? 3;
  const live = await runLiveGuiEvalSuite({ observe: input.observe });
  const subgoalScores: Record<string, number> = {};
  const rows: TaskBenchmarkRow[] = [];
  for (const task of GUI_EVAL_TASKS) {
    const scored = live.tasks.find((row) => row.taskId === task.id);
    subgoalScores[task.id] = scored?.subgoalScore ?? 0;
    const row = await evaluateTaskTrials({
      taskId: task.id,
      trials,
      k,
      providerId: input.providerId ?? "xai",
      runTrial: async () => {
        const observation = await input.observe(task);
        const sub = scoreGuiSubgoals(task, observation);
        subgoalScores[task.id] = sub.score;
        return {
          passed: scoreGuiFinal(task, observation),
          usage: {
            promptTokens: 1_200,
            completionTokens: 120,
            totalTokens: 1_320,
            cachedPromptTokens: 840,
            source: "estimate",
          },
        };
      },
    });
    rows.push(row);
  }
  return { ...summarizeBenchmarkRows(rows, trials, k), subgoalScores };
}
