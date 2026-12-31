/** Shared statistics and provenance helpers for the PC driver benchmarks. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { redactSecrets } from "../packages/tools/src/secret-redaction.ts";

export type Provenance = "simulated" | "replay" | "live";
export const PROVENANCES: readonly Provenance[] = ["simulated", "replay", "live"];

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function assertProvenance(value: unknown): Provenance {
  if (!PROVENANCES.includes(value as Provenance)) {
    throw new Error(`Unknown provenance: ${String(value)}`);
  }
  return value as Provenance;
}

export function singleProvenance(values: Iterable<unknown>): Provenance {
  const seen = new Set<Provenance>();
  for (const value of values) seen.add(assertProvenance(value));
  const [only] = seen;
  if (seen.size !== 1 || !only) {
    throw new Error(`Refusing to mix provenance (${[...seen].join(", ") || "none"})`);
  }
  return only;
}

const sorted = (values: readonly number[]) => [...values].sort((a, b) => a - b);

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const s = sorted(values);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

/** Nearest-rank percentile: the smallest value with at least p of samples at or below it. */
export function nearestRank(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const rank = Math.ceil(Number((p * values.length).toFixed(9)));
  return sorted(values)[Math.min(values.length, Math.max(1, rank)) - 1] as number;
}

export interface Distribution {
  count: number;
  medianMs: number | null;
  p95Ms: number | null;
}

export const round = (value: number) => Math.round(value * 1000) / 1000;

export function distribution(values: readonly number[]): Distribution {
  return { count: values.length, medianMs: median(values), p95Ms: nearestRank(values, 0.95) };
}

export function isDuration(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** Reduces free text to a bounded machine-readable reason code. */
export function reasonCode(value: unknown, fallback = "unspecified"): string {
  if (typeof value !== "string") return fallback;
  return /^[a-z0-9][a-z0-9_.:-]{0,63}$/i.test(value) ? value : "other";
}

/** Project redaction plus hyphenated API keys. */
export function scrubSecrets(text: string): string {
  return redactSecrets(text).replace(
    /\b(?:sk|rk|ghp|gho|github_pat|xai|nvapi|gsk)[-_][A-Za-z0-9_-]{16,}/g,
    "[secret]",
  );
}

export class TimeoutError extends Error {
  constructor() {
    super("timeout");
  }
}

export async function withTimeout<T>(
  work: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError());
    }, ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => work(controller.signal)), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** Identifies the working tree by HEAD and a digest of the given source files. */
export function workingTreeBuildId(files: string[]): string {
  let head = "nogit";
  try {
    head = execFileSync("git", ["rev-parse", "--short=10", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // Not a git checkout.
  }
  const hash = createHash("sha256");
  for (const file of files) {
    const path = resolve(repoRoot, file);
    hash.update(file).update(existsSync(path) ? new Uint8Array(readFileSync(path)) : "missing");
  }
  return `${head}-${hash.digest("hex").slice(0, 12)}`;
}

export function cliArg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
