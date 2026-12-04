/**
 * Derive "Run Wrapped" story stats from the real chat/action log.
 * Never invents counts — missing fields stay null/empty.
 */

export type WrappedLogItem = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  runId?: string;
  toolName?: string;
  modality?: "text" | "screenshot";
};

export type RunWrappedStats = {
  runId: string;
  sites: string[];
  actionCount: number;
  durationMs: number | null;
  textReads: number;
  screenshotReads: number;
  /** Only set when the log carries real usage; otherwise null (never faked). */
  tokensSaved: number | null;
  filesMade: string[];
  statusLabel: "Speedrunner" | "Careful Reader" | "Tab Hoarder" | "Form Whisperer" | "Explorer";
  startedAt: number | null;
  endedAt: number | null;
};

function hostFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (!url.hostname) return null;
    return url.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function parseJson(content: string): Record<string, unknown> | null {
  const trimmed = content.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return null;
  try {
    const value = JSON.parse(trimmed) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function collectSites(toolName: string | undefined, content: string, sites: Set<string>) {
  const name = (toolName ?? "").replace(/ result$/, "");
  const params = parseJson(content);
  const action = typeof params?.action === "string" ? params.action : "";
  const url = typeof params?.url === "string" ? params.url : "";
  if (
    name === "BrowserNavigate" ||
    name === "BrowserOpen" ||
    action === "navigate" ||
    action === "new_tab" ||
    action === "open"
  ) {
    const host = hostFromUrl(url);
    if (host) sites.add(host);
  }
  // Also scrape bare URLs from content when navigate tools stringify differently.
  const match = content.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
  for (const raw of match.slice(0, 8)) {
    const host = hostFromUrl(raw.replace(/[),.;]+$/, ""));
    if (host) sites.add(host);
  }
}

function collectFiles(toolName: string | undefined, content: string, files: Set<string>) {
  const name = (toolName ?? "").replace(/ result$/, "");
  const params = parseJson(content);
  const path =
    (typeof params?.path === "string" && params.path) ||
    (typeof params?.file === "string" && params.file) ||
    (typeof params?.filename === "string" && params.filename) ||
    "";
  if (
    /write|create|save|upload|edit/i.test(name) ||
    (typeof params?.action === "string" && /write|create|save/i.test(params.action))
  ) {
    if (path) files.add(path.split(/[/\\]/).pop() || path);
  }
}

function isActionStart(item: WrappedLogItem): boolean {
  if (item.role !== "tool") return false;
  const name = item.toolName ?? "";
  if (/ result$/.test(name)) return false;
  if (name === "Approval required") return false;
  return Boolean(name);
}

function pickStatus(input: {
  actionCount: number;
  durationMs: number | null;
  textReads: number;
  screenshotReads: number;
  sites: number;
  typeActions: number;
}): RunWrappedStats["statusLabel"] {
  const { actionCount, durationMs, textReads, screenshotReads, sites, typeActions } = input;
  const secs = durationMs != null ? Math.max(1, durationMs / 1000) : null;
  const aps = secs != null ? actionCount / secs : 0;
  if (sites >= 5) return "Tab Hoarder";
  if (screenshotReads > textReads && screenshotReads >= 3) return "Careful Reader";
  if (typeActions >= 4 && typeActions >= actionCount * 0.25) return "Form Whisperer";
  if (aps >= 0.8 && actionCount >= 8) return "Speedrunner";
  return "Explorer";
}

export function buildRunWrappedStats(
  items: readonly WrappedLogItem[],
  runId: string,
  timing?: { startedAt?: number | null; endedAt?: number | null; tokensSaved?: number | null },
): RunWrappedStats | null {
  const rows = items.filter((item) => item.runId === runId);
  if (!rows.length) return null;

  const sites = new Set<string>();
  const files = new Set<string>();
  let actionCount = 0;
  let textReads = 0;
  let screenshotReads = 0;
  let typeActions = 0;

  for (const item of rows) {
    if (isActionStart(item)) {
      actionCount += 1;
      collectSites(item.toolName, item.content, sites);
      collectFiles(item.toolName, item.content, files);
      const params = parseJson(item.content);
      const action = typeof params?.action === "string" ? params.action : "";
      const name = (item.toolName ?? "").replace(/ result$/, "");
      if (action === "type" || name === "BrowserType") typeActions += 1;
      if (action === "navigate" || action === "new_tab" || name === "BrowserNavigate") {
        // counted via sites
      }
    }
    if (item.modality === "text") textReads += 1;
    if (item.modality === "screenshot") screenshotReads += 1;
  }

  const startedAt = timing?.startedAt ?? null;
  const endedAt = timing?.endedAt ?? null;
  const durationMs =
    startedAt != null && endedAt != null && endedAt >= startedAt ? endedAt - startedAt : null;
  const tokensSaved =
    typeof timing?.tokensSaved === "number" && Number.isFinite(timing.tokensSaved)
      ? Math.max(0, Math.round(timing.tokensSaved))
      : null;

  const siteList = [...sites].slice(0, 24);
  return {
    runId,
    sites: siteList,
    actionCount,
    durationMs,
    textReads,
    screenshotReads,
    tokensSaved,
    filesMade: [...files].slice(0, 24),
    statusLabel: pickStatus({
      actionCount,
      durationMs,
      textReads,
      screenshotReads,
      sites: siteList.length,
      typeActions,
    }),
    startedAt,
    endedAt,
  };
}

export function formatDuration(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  if (m <= 0) return `${s}s`;
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

const WRAPPED_KEY = "agentos:run-wrapped";

export function rememberWrappedRun(botId: string, stats: RunWrappedStats): void {
  try {
    const raw = window.localStorage.getItem(WRAPPED_KEY);
    const store = raw ? (JSON.parse(raw) as Record<string, RunWrappedStats[]>) : {};
    const list = Array.isArray(store[botId]) ? store[botId] : [];
    const next = [stats, ...list.filter((row) => row.runId !== stats.runId)].slice(0, 20);
    store[botId] = next;
    window.localStorage.setItem(WRAPPED_KEY, JSON.stringify(store));
  } catch {
    // best-effort
  }
}

export function listRememberedWrapped(botId: string): RunWrappedStats[] {
  try {
    const raw = window.localStorage.getItem(WRAPPED_KEY);
    if (!raw) return [];
    const store = JSON.parse(raw) as Record<string, RunWrappedStats[]>;
    return Array.isArray(store[botId]) ? store[botId] : [];
  } catch {
    return [];
  }
}
