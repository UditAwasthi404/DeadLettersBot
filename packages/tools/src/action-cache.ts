/**
 * E1 — Action cache: key = hash(instruction, normalized URL, scoped a11y digest).
 * Hit skips LLM. Determinism ladder: goto → cached act → per-step act → full agent.
 * C2 — Self-heal: on cache miss/fail, re-resolve that step only, update cache.
 */

import { createHash } from "node:crypto";

export type CacheAction =
  | { action: "navigate"; url: string }
  | { action: "click"; query?: string; ref?: string; mark?: number }
  | { action: "type"; text: string; query?: string; ref?: string; submit?: boolean }
  | { action: "key"; key: string }
  | { action: "select"; text: string; query?: string; ref?: string }
  | Record<string, unknown>;

export interface CacheEntry {
  key: string;
  instruction: string;
  urlHost: string;
  urlPath: string;
  a11yDigest: string;
  steps: CacheAction[];
  healed: number;
  updatedAt: string;
}

export type DeterminismLevel = "goto" | "cached_act" | "per_step" | "full_agent";

export class ActionCache {
  private readonly rows = new Map<string, CacheEntry>();
  enabled = process.env.AGENTOS_E1_CACHE !== "0";

  static cacheKey(instruction: string, url: string, a11yDigest: string): string {
    const hostPath = normalizeUrlKey(url);
    return createHash("sha256")
      .update(`${instruction.trim().toLowerCase()}\n${hostPath}\n${a11yDigest}`)
      .digest("hex")
      .slice(0, 32);
  }

  put(entry: Omit<CacheEntry, "key" | "updatedAt"> & { key?: string }): CacheEntry {
    const key =
      entry.key ??
      ActionCache.cacheKey(
        entry.instruction,
        `https://${entry.urlHost}${entry.urlPath}`,
        entry.a11yDigest,
      );
    const row: CacheEntry = {
      ...entry,
      key,
      updatedAt: new Date().toISOString(),
    };
    this.rows.set(key, row);
    return row;
  }

  get(instruction: string, url: string, a11yDigest: string): CacheEntry | null {
    if (!this.enabled) return null;
    const key = ActionCache.cacheKey(instruction, url, a11yDigest);
    return this.rows.get(key) ?? null;
  }

  getByKey(key: string): CacheEntry | null {
    return this.rows.get(key) ?? null;
  }

  /** C2: replace one failed step and bump healed. */
  healStep(key: string, index: number, step: CacheAction): CacheEntry | null {
    const row = this.rows.get(key);
    if (!row || index < 0 || index >= row.steps.length) return null;
    const steps = [...row.steps];
    steps[index] = step;
    const next = { ...row, steps, healed: row.healed + 1, updatedAt: new Date().toISOString() };
    this.rows.set(key, next);
    return next;
  }

  clear(): void {
    this.rows.clear();
  }

  size(): number {
    return this.rows.size;
  }

  entries(): CacheEntry[] {
    return [...this.rows.values()];
  }

  load(entries: readonly CacheEntry[]): void {
    for (const entry of entries) {
      if (!entry?.key) continue;
      this.rows.set(entry.key, { ...entry, steps: [...entry.steps] });
    }
  }
}

export function normalizeUrlKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname.replace(/\/$/, "") || "/"}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/**
 * Determinism ladder: prefer the cheapest path that can finish the task.
 * goto → cached_act → per_step → full_agent.
 */
export function pickDeterminismLevel(input: {
  cacheHit: boolean;
  cacheSteps: number;
  previousFail?: boolean;
}): DeterminismLevel {
  if (input.previousFail) return "full_agent";
  if (input.cacheHit && input.cacheSteps > 0) return "cached_act";
  if (input.cacheHit) return "goto";
  return "per_step";
}

export function digestScopedOutline(outline: string, scope?: string): string {
  const body = scope
    ? outline
        .split("\n")
        .filter((l) => l.toLowerCase().includes(scope.toLowerCase()))
        .join("\n")
    : outline;
  return createHash("sha256").update(body.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16);
}
