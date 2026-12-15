export function parseAgentOrder(raw: string | null): string[] {
  try {
    const parsed = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string");
  } catch {
    return [];
  }
}

export function orderByIds<T extends { id: string }>(
  items: readonly T[],
  ids: readonly string[],
): T[] {
  const rank = new Map(ids.map((id, index) => [id, index]));
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const aRank = rank.get(a.item.id);
      const bRank = rank.get(b.item.id);
      const aKnown = aRank !== undefined;
      const bKnown = bRank !== undefined;
      if (aKnown && bKnown && aRank !== bRank) return aRank - bRank;
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
      return a.index - b.index;
    })
    .map((row) => row.item);
}

/** Move `fromId` to the slot currently held by `toId`. Unknown ids are left in place. */
export function moveId(ids: readonly string[], fromId: string, toId: string): string[] {
  if (!fromId || fromId === toId || !ids.includes(fromId) || !ids.includes(toId)) return [...ids];
  const next = ids.filter((id) => id !== fromId);
  const index = next.indexOf(toId);
  next.splice(index, 0, fromId);
  return next;
}
