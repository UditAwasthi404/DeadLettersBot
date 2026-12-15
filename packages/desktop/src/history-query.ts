/** History URL, newest page first. Pass the previous nextCursor to read older turns. */
export function historyPath(conversationId: string, cursor?: string, limit = 100): string {
  const params = new URLSearchParams({ limit: String(limit) });
  if (cursor) params.set("cursor", cursor);
  return `/v1/conversations/${encodeURIComponent(conversationId)}/history?${params}`;
}

/** Keep the longer record when the open thread and the search index overlap. */
export function mergeSearchText(live: string, indexed: string): string {
  if (!indexed) return live;
  if (!live) return indexed;
  if (indexed.includes(live)) return indexed;
  if (live.includes(indexed)) return live;
  return `${indexed}\n${live}`;
}
