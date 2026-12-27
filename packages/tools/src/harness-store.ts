/**
 * Durable per-account, per-domain store for ActionCache, WorkflowMemory, and RecipeBook.
 * Uses a JSON file so VM browser sessions survive process restarts without a new schema.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CacheEntry } from "./action-cache.ts";
import type { FlowRecipe } from "./agent-harness.ts";
import type { InducedRecipe, SiteCard } from "./workflow-memory.ts";

export interface HarnessSnapshot {
  accountId: string;
  domain: string;
  recipes: FlowRecipe[];
  cache: CacheEntry[];
  induced: InducedRecipe[];
  cards: SiteCard[];
  updatedAt: string;
}

export function harnessStoreDir(): string {
  return process.env.AGENTOS_HARNESS_STORE_DIR?.trim() || join(tmpdir(), "agentos-harness");
}

export function harnessStorePath(
  accountId: string,
  domain: string,
  root = harnessStoreDir(),
): string {
  const account = sanitize(accountId || "local");
  const host = sanitize(domain || "page");
  return join(root, account, `${host}.json`);
}

function sanitize(value: string): string {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "_")
      .slice(0, 80) || "x"
  );
}

export function emptyHarnessSnapshot(accountId: string, domain: string): HarnessSnapshot {
  return {
    accountId: accountId.trim() || "local",
    domain: domain.trim().toLowerCase() || "page",
    recipes: [],
    cache: [],
    induced: [],
    cards: [],
    updatedAt: new Date().toISOString(),
  };
}

export function loadHarnessSnapshot(
  accountId: string,
  domain: string,
  root = harnessStoreDir(),
): HarnessSnapshot {
  const path = harnessStorePath(accountId, domain, root);
  if (!existsSync(path)) return emptyHarnessSnapshot(accountId, domain);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<HarnessSnapshot>;
    return {
      ...emptyHarnessSnapshot(accountId, domain),
      recipes: Array.isArray(parsed.recipes) ? parsed.recipes : [],
      cache: Array.isArray(parsed.cache) ? parsed.cache : [],
      induced: Array.isArray(parsed.induced) ? parsed.induced : [],
      cards: Array.isArray(parsed.cards) ? parsed.cards : [],
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return emptyHarnessSnapshot(accountId, domain);
  }
}

export function saveHarnessSnapshot(snapshot: HarnessSnapshot, root = harnessStoreDir()): void {
  const path = harnessStorePath(snapshot.accountId, snapshot.domain, root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({ ...snapshot, updatedAt: new Date().toISOString() }, null, 2),
    "utf8",
  );
}

/** Replay is allowed only when both the URL key and accessibility digest still match. */
export function cacheReplayAllowed(
  entry: Pick<CacheEntry, "urlHost" | "urlPath" | "a11yDigest">,
  url: string,
  a11yDigest: string,
): boolean {
  if (!entry.a11yDigest || entry.a11yDigest !== a11yDigest) return false;
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/$/, "") || "/";
    return parsed.host === entry.urlHost && path === (entry.urlPath.replace(/\/$/, "") || "/");
  } catch {
    return false;
  }
}
