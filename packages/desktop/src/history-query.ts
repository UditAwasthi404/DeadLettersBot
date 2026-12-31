/** History URL for a bot's single conversation, newest page first. Pass nextCursor for older turns. */
export function historyPath(botId: string, cursor?: string, limit = 100): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return `${clearHistoryPath(botId)}?${params}`;
}

export function clearHistoryPath(botId: string): string {
  return `/v1/bots/${encodeURIComponent(botId)}/history`;
}

/** Keep the longer record when the open thread and the search index overlap. */
export function mergeSearchText(live: string, indexed: string): string {
  if (!indexed) return live;
  if (!live) return indexed;
  if (indexed.includes(live)) return indexed;
  if (live.includes(indexed)) return live;
  return `${indexed}\n${live}`;
}

export type HistoryPage<T> = { items: T[]; cursor: string };

export function readHistoryPage<T>(result: unknown): HistoryPage<T> | null {
  if (!result || typeof result !== "object") return null;
  const { items, nextCursor } = result as { items?: unknown; nextCursor?: unknown };
  if (!Array.isArray(items)) return null;
  return { items: items as T[], cursor: typeof nextCursor === "string" ? nextCursor : "" };
}

type Searchable = { id: string; role: string; content: string; runId?: string; createdAt?: string };

export function matchesMessage(item: Searchable, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    Boolean(needle) &&
    (item.role === "user" || item.role === "assistant") &&
    item.content.toLowerCase().includes(needle)
  );
}

/** Matching messages, newest first. */
export function searchMessages<T extends Searchable>(
  items: readonly T[],
  query: string,
  limit = 30,
): T[] {
  const hits: T[] = [];
  const seen = new Set<string>();
  for (let index = items.length - 1; index >= 0 && hits.length < limit; index -= 1) {
    const item = items[index];
    if (!item || !matchesMessage(item, query)) continue;
    const key = `${item.runId ?? item.id}:${item.role}:${item.content}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(item);
  }
  return hits;
}

/** The loaded message that a search hit refers to. */
export function findMessage<T extends Searchable>(
  items: readonly T[],
  target: Searchable,
): T | undefined {
  return (
    items.find((item) => item.id === target.id) ??
    (target.runId
      ? items.find(
          (item) =>
            item.runId === target.runId &&
            item.role === target.role &&
            (item.content === target.content || item.content.startsWith(target.content)),
        )
      : undefined)
  );
}

/** Put an older page in front without repeating messages. */
export function prependHistory<T extends { id: string; role: string }>(
  older: readonly T[],
  current: readonly T[],
): T[] {
  const seen = new Set(current.map((item) => `${item.id}:${item.role}`));
  return [...older.filter((item) => !seen.has(`${item.id}:${item.role}`)), ...current];
}
