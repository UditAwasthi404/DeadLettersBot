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

export const AGENT_ORDER_KEY = "agentos:agent-order";
export const PINNED_BOTS_KEY = "agentos:pinned-bots";

export function readStoredIds(key: string): string[] {
  try {
    return parseAgentOrder(localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function storeIds(key: string, ids: readonly string[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Ignore private-mode storage failures.
  }
}

/** Move `fromId` to the position `toId` holds, in either direction. */
export function reorderId(ids: readonly string[], fromId: string, toId: string): string[] {
  const target = ids.indexOf(toId);
  if (fromId === toId || target < 0 || !ids.includes(fromId)) return [...ids];
  const next = ids.filter((id) => id !== fromId);
  next.splice(target, 0, fromId);
  return next;
}

/** Pinned bots first, then the saved order. */
export function arrangeBots<T extends { id: string }>(
  bots: readonly T[],
  order: readonly string[],
  pinned: readonly string[],
): T[] {
  const ordered = orderByIds(bots, order);
  const pins = new Set(pinned);
  return [...ordered.filter((bot) => pins.has(bot.id)), ...ordered.filter((bot) => !pins.has(bot.id))];
}
