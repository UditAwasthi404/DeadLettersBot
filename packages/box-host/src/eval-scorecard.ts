/**
 * Tier 3 release scorecard: pass@1, pass@k, step efficiency, P95 latency,
 * cache hit rate, and regression diffs against a baseline JSON.
 */

export interface ScorecardTaskResult {
  taskId: string;
  successes: number;
  trials: number;
  steps: number;
  latencyMs: number[];
  cacheHits: number;
  cacheLookups: number;
  tokens?: number;
  costUsd?: number;
}

export interface ScorecardBudgets {
  minPassAt1: number;
  minPassAtK: number;
  maxMeanStepsPerSuccess: number;
  maxP95LatencyMs: number;
  minCacheHitRate: number;
}

export interface Scorecard {
  suite: string;
  k: number;
  tasks: number;
  passAt1: number;
  passAtK: number;
  meanStepsPerSuccess: number;
  p95LatencyMs: number;
  cacheHitRate: number;
  totalTokens: number;
  costUsd: number;
  rows: ScorecardTaskResult[];
}

export interface ScorecardDiff {
  metric: string;
  baseline: number;
  current: number;
  delta: number;
  regressed: boolean;
}

export const DEFAULT_RELEASE_BUDGETS: ScorecardBudgets = {
  minPassAt1: 0.5,
  minPassAtK: 0.6,
  maxMeanStepsPerSuccess: 25,
  maxP95LatencyMs: 1500,
  minCacheHitRate: 0,
};

function binomial(n: number, k: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(k) || k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  const effK = Math.min(k, n - k);
  let result = 1;
  for (let i = 1; i <= effK; i += 1) result = Math.round((result * (n - effK + i)) / i);
  return result;
}

/** Unbiased pass@k: 1 - C(n-c, k) / C(n, k). */
export function passAtK(n: number, c: number, k: number): number {
  if (n <= 0 || k <= 0) return 0;
  if (c <= 0) return 0;
  if (k === 1) return c / n;
  const denom = binomial(n, k);
  if (denom === 0) return c > 0 ? 1 : 0;
  return 1 - binomial(n - c, k) / denom;
}

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[index] ?? 0;
}

export function computeScorecard(
  suite: string,
  rows: readonly ScorecardTaskResult[],
  k = 1,
): Scorecard {
  const tasks = rows.length;
  const passAt1 = tasks
    ? rows.reduce((acc, row) => acc + (row.trials ? row.successes / row.trials : 0), 0) / tasks
    : 0;
  const passAtKValue = tasks
    ? rows.reduce((acc, row) => acc + passAtK(row.trials, row.successes, k), 0) / tasks
    : 0;
  const successes = rows.reduce((acc, row) => acc + row.successes, 0);
  const steps = rows.reduce((acc, row) => acc + row.steps, 0);
  const latencies = rows.flatMap((row) => row.latencyMs);
  const cacheHits = rows.reduce((acc, row) => acc + row.cacheHits, 0);
  const cacheLookups = rows.reduce((acc, row) => acc + row.cacheLookups, 0);
  return {
    suite,
    k,
    tasks,
    passAt1,
    passAtK: passAtKValue,
    meanStepsPerSuccess: successes > 0 ? steps / successes : steps,
    p95LatencyMs: percentile(latencies, 0.95),
    cacheHitRate: cacheLookups > 0 ? cacheHits / cacheLookups : 0,
    totalTokens: rows.reduce((acc, row) => acc + (row.tokens ?? 0), 0),
    costUsd: rows.reduce((acc, row) => acc + (row.costUsd ?? 0), 0),
    rows: [...rows],
  };
}

export function diffScorecard(baseline: Scorecard, current: Scorecard): ScorecardDiff[] {
  const higherIsBetter = new Set(["passAt1", "passAtK", "cacheHitRate"]);
  const metrics: Array<keyof Scorecard> = [
    "passAt1",
    "passAtK",
    "meanStepsPerSuccess",
    "p95LatencyMs",
    "cacheHitRate",
  ];
  return metrics.map((metric) => {
    const before = Number(baseline[metric] ?? 0);
    const after = Number(current[metric] ?? 0);
    const delta = after - before;
    const regressed = higherIsBetter.has(metric) ? after + 1e-9 < before : after - 1e-9 > before;
    return { metric, baseline: before, current: after, delta, regressed };
  });
}

export function scorecardMeetsBudgets(
  scorecard: Scorecard,
  budgets: ScorecardBudgets = DEFAULT_RELEASE_BUDGETS,
): string[] {
  const failures: string[] = [];
  if (scorecard.passAt1 < budgets.minPassAt1) {
    failures.push(`pass@1 ${scorecard.passAt1.toFixed(3)} < ${budgets.minPassAt1}`);
  }
  if (scorecard.passAtK < budgets.minPassAtK) {
    failures.push(`pass@${scorecard.k} ${scorecard.passAtK.toFixed(3)} < ${budgets.minPassAtK}`);
  }
  if (scorecard.meanStepsPerSuccess > budgets.maxMeanStepsPerSuccess) {
    failures.push(
      `steps/success ${scorecard.meanStepsPerSuccess.toFixed(2)} > ${budgets.maxMeanStepsPerSuccess}`,
    );
  }
  if (scorecard.p95LatencyMs > budgets.maxP95LatencyMs) {
    failures.push(`P95 latency ${scorecard.p95LatencyMs}ms > ${budgets.maxP95LatencyMs}ms`);
  }
  if (scorecard.cacheHitRate < budgets.minCacheHitRate) {
    failures.push(
      `cache hit rate ${scorecard.cacheHitRate.toFixed(3)} < ${budgets.minCacheHitRate}`,
    );
  }
  return failures;
}

export interface ExternalBenchRow {
  task_id?: string;
  taskId?: string;
  success?: boolean;
  reward?: number;
  steps?: number;
  latency_ms?: number;
  latencyMs?: number;
  cache_hits?: number;
  cacheHits?: number;
  tokens?: number;
  cost_usd?: number;
}

function adaptRows(rows: readonly ExternalBenchRow[]): ScorecardTaskResult[] {
  return rows.map((row, index) => {
    const success = row.success === true || (row.reward ?? 0) > 0;
    return {
      taskId: row.taskId ?? row.task_id ?? `task-${index + 1}`,
      successes: success ? 1 : 0,
      trials: 1,
      steps: row.steps ?? 0,
      latencyMs: [row.latencyMs ?? row.latency_ms ?? 0],
      cacheHits: row.cacheHits ?? row.cache_hits ?? 0,
      cacheLookups: 1,
      tokens: row.tokens,
      costUsd: row.cost_usd,
    };
  });
}

/** OSWorld result adapter. Accepts a JSON array or `{ tasks: [...] }`. */
export function adaptOsworldResults(raw: unknown): ScorecardTaskResult[] {
  const rows = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as { tasks?: unknown }).tasks)
      ? ((raw as { tasks: ExternalBenchRow[] }).tasks ?? [])
      : [];
  return adaptRows(rows as ExternalBenchRow[]);
}

/** WindowsAgentArena result adapter. Same row shape as OSWorld for scorecards. */
export function adaptWindowsAgentArenaResults(raw: unknown): ScorecardTaskResult[] {
  return adaptOsworldResults(raw);
}
