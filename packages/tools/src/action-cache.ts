/**
 * E1 — Action cache: key = hash(instruction, normalized URL, scoped a11y digest).
 * Hit skips LLM. Determinism ladder: goto → cached act → per-step act → full agent.
 * C2 — Self-heal: on cache miss/fail, re-resolve that step only, update cache.
 */

import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type SqlDatabase, openSqlite } from "./sqlite-store.ts";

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

/** Default TTL for a verified host-lane cache row. */
export const HOST_ACTION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface HostActionCacheKey {
  appName: string;
  windowTitlePattern: string;
  controlName: string;
  controlRole: string;
  actionKind: string;
}

export interface HostActionCacheEntry extends HostActionCacheKey {
  key: string;
  payload: Record<string, unknown>;
  digest: string;
  hits: number;
  misses: number;
  ttlMs: number;
  updatedAt: number;
  expiresAt: number;
}

const PASSWORDISH = /\b(password|passcode|passwd|pin|otp|2fa|secret)\b/i;

export function normalizeWindowTitlePattern(title: string): string {
  return title.replace(/\s+/g, " ").trim().toLowerCase().slice(0, 160);
}

export function hostActionCacheKey(parts: HostActionCacheKey): string {
  const raw = [
    parts.appName.trim().toLowerCase(),
    normalizeWindowTitlePattern(parts.windowTitlePattern),
    parts.controlName.trim().toLowerCase(),
    parts.controlRole.trim().toLowerCase(),
    parts.actionKind.trim().toLowerCase(),
  ].join("\n");
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export function hostActionCachePath(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.AGENTOS_ACTION_CACHE_PATH?.trim();
  if (explicit) return explicit;
  return join(tmpdir(), "agentos-host-action-cache.sqlite");
}

function asInt(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * SQLite-backed host action cache keyed by
 * (appName, windowTitlePattern, controlName/role, actionKind).
 * Hits skip the model when the UIA/DOM digest still matches.
 */
export class SqliteActionCache {
  readonly enabled: boolean;
  private readonly db: SqlDatabase;

  constructor(path = hostActionCachePath(), env: Record<string, string | undefined> = process.env) {
    this.enabled = env.AGENTOS_E1_CACHE !== "0";
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = openSqlite(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS host_actions (
        key TEXT PRIMARY KEY,
        app_name TEXT NOT NULL,
        window_title_pattern TEXT NOT NULL,
        control_name TEXT NOT NULL,
        control_role TEXT NOT NULL,
        action_kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        digest TEXT NOT NULL,
        hits INTEGER NOT NULL DEFAULT 0,
        misses INTEGER NOT NULL DEFAULT 0,
        ttl_ms INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS host_action_stats (
        key TEXT PRIMARY KEY,
        hits INTEGER NOT NULL DEFAULT 0,
        misses INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  put(
    parts: HostActionCacheKey,
    payload: Record<string, unknown>,
    digest: string,
    ttlMs = HOST_ACTION_CACHE_TTL_MS,
    now = Date.now(),
  ): HostActionCacheEntry | null {
    if (PASSWORDISH.test(parts.controlName) || PASSWORDISH.test(String(payload.element ?? ""))) {
      return null;
    }
    if (payload.sensitive === true) return null;
    if (payload.isPassword === true) return null;
    if (
      PASSWORDISH.test(parts.windowTitlePattern) ||
      PASSWORDISH.test(String(payload.text ?? ""))
    ) {
      return null;
    }
    const key = hostActionCacheKey(parts);
    const existing = this.row(key);
    const hits = existing?.hits ?? 0;
    const misses = existing?.misses ?? 0;
    const entry: HostActionCacheEntry = {
      ...parts,
      key,
      payload: { ...payload },
      digest,
      hits,
      misses,
      ttlMs,
      updatedAt: now,
      expiresAt: now + Math.max(1, ttlMs),
    };
    this.db
      .prepare(
        `INSERT INTO host_actions (
          key, app_name, window_title_pattern, control_name, control_role, action_kind,
          payload, digest, hits, misses, ttl_ms, updated_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          payload = excluded.payload,
          digest = excluded.digest,
          ttl_ms = excluded.ttl_ms,
          updated_at = excluded.updated_at,
          expires_at = excluded.expires_at`,
      )
      .run(
        entry.key,
        entry.appName,
        entry.windowTitlePattern,
        entry.controlName,
        entry.controlRole,
        entry.actionKind,
        JSON.stringify(entry.payload),
        entry.digest,
        entry.hits,
        entry.misses,
        entry.ttlMs,
        entry.updatedAt,
        entry.expiresAt,
      );
    return entry;
  }

  get(parts: HostActionCacheKey, digest: string, now = Date.now()): HostActionCacheEntry | null {
    if (!this.enabled) return null;
    const key = hostActionCacheKey(parts);
    const row = this.row(key);
    if (!row) {
      this.bump(key, "misses");
      return null;
    }
    if (row.expiresAt <= now) {
      this.invalidate(parts);
      this.bump(key, "misses");
      return null;
    }
    if (digest && row.digest && digest !== row.digest) {
      this.bump(key, "misses");
      return null;
    }
    this.bump(key, "hits");
    return { ...row, hits: row.hits + 1 };
  }

  /** UIA could not find the cached control; drop the row so the next step re-resolves. */
  invalidateOnUiaMiss(parts: HostActionCacheKey): void {
    const key = hostActionCacheKey(parts);
    this.bump(key, "misses");
    this.invalidate(parts);
  }

  invalidate(parts: HostActionCacheKey): void {
    this.db.prepare("DELETE FROM host_actions WHERE key = ?").run(hostActionCacheKey(parts));
  }

  stats(parts: HostActionCacheKey): { hits: number; misses: number } {
    const key = hostActionCacheKey(parts);
    const raw = this.db
      .prepare("SELECT hits, misses FROM host_action_stats WHERE key = ?")
      .get(key);
    if (raw && typeof raw === "object") {
      const row = raw as Record<string, unknown>;
      return { hits: asInt(row.hits), misses: asInt(row.misses) };
    }
    const cached = this.row(key);
    return { hits: cached?.hits ?? 0, misses: cached?.misses ?? 0 };
  }

  close(): void {
    this.db.close();
  }

  private bump(key: string, column: "hits" | "misses"): void {
    this.db
      .prepare(
        `INSERT INTO host_action_stats (key, hits, misses) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET ${column} = ${column} + 1`,
      )
      .run(key, column === "hits" ? 1 : 0, column === "misses" ? 1 : 0);
    this.db.prepare(`UPDATE host_actions SET ${column} = ${column} + 1 WHERE key = ?`).run(key);
  }

  private row(key: string): HostActionCacheEntry | null {
    const raw = this.db.prepare("SELECT * FROM host_actions WHERE key = ?").get(key);
    if (!raw || typeof raw !== "object") return null;
    const row = raw as Record<string, unknown>;
    let payload: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(asText(row.payload) || "{}") as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = {};
    }
    return {
      key: asText(row.key),
      appName: asText(row.app_name),
      windowTitlePattern: asText(row.window_title_pattern),
      controlName: asText(row.control_name),
      controlRole: asText(row.control_role),
      actionKind: asText(row.action_kind),
      payload,
      digest: asText(row.digest),
      hits: asInt(row.hits),
      misses: asInt(row.misses),
      ttlMs: asInt(row.ttl_ms, HOST_ACTION_CACHE_TTL_MS),
      updatedAt: asInt(row.updated_at),
      expiresAt: asInt(row.expires_at),
    };
  }
}
