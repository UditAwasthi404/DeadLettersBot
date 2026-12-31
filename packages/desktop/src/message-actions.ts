export type MessageSource = {
  title: string;
  url: string;
  host: string;
};

export type Reaction = "up" | "down";

type ToolMessage = {
  role?: string;
  toolName?: string;
  content: string;
  runId?: string;
  approval?: unknown;
};

function remember(out: MessageSource[], seen: Set<string>, title: string, url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  const key = parsed.toString();
  if (seen.has(key) || out.length >= 4) return;
  seen.add(key);
  const host = parsed.host.replace(/^www\./, "");
  out.push({ title: title.trim().slice(0, 80) || host, url: key, host });
}

function readRow(out: MessageSource[], seen: Set<string>, value: unknown) {
  if (!value || typeof value !== "object") return;
  const row = value as Record<string, unknown>;
  if (typeof row.url === "string") {
    remember(out, seen, typeof row.title === "string" ? row.title : "", row.url);
  }
  if (!Array.isArray(row.results)) return;
  for (const item of row.results) readRow(out, seen, item);
}

/** Numbered source chips from SearchWeb / FetchURL results in one turn. */
export function sourcesFromToolMessages(messages: readonly ToolMessage[]): MessageSource[] {
  const out: MessageSource[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const name = message.toolName ?? "";
    if (!/searchweb|fetchurl|websearch/i.test(name)) continue;
    try {
      readRow(out, seen, JSON.parse(message.content));
    } catch {
      // Tool text that is not JSON has no link to show.
    }
  }
  return out;
}

export function toolsBeforeAnswer<T extends { id: string; role: string; runId?: string; approval?: unknown }>(
  items: readonly T[],
  messageId: string,
): T[] {
  const index = items.findIndex((item) => item.id === messageId);
  if (index < 0) return [];
  const runId = items[index]?.runId;
  if (runId) {
    return items.filter(
      (item) => item.role === "tool" && item.runId === runId && !item.approval,
    );
  }
  const tools: T[] = [];
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const item = items[cursor];
    if (!item || item.role === "user") break;
    if (item.role === "tool" && !item.approval) tools.push(item);
  }
  return tools;
}

export function retryTextFor(
  items: readonly { id: string; role: string; content: string }[],
  messageId: string,
): string {
  const index = items.findIndex((item) => item.id === messageId);
  if (index < 0) return "";
  const current = items[index];
  if (current?.role === "user") return current.content.trim();
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const item = items[cursor];
    if (item?.role === "user" && item.content.trim()) return item.content.trim();
  }
  return "";
}

export type MessageContext<T> = {
  tools: readonly T[];
  retryText: string;
};

/** One-pass lookup equivalent to calling toolsBeforeAnswer and retryTextFor per message. */
export function indexMessageContexts<
  T extends { id: string; role: string; content: string; runId?: string; approval?: unknown },
>(items: readonly T[]): Map<string, MessageContext<T>> {
  const none: readonly T[] = [];
  const byRun = new Map<string, T[]>();
  for (const item of items) {
    if (item.role !== "tool" || !item.runId || item.approval) continue;
    const list = byRun.get(item.runId);
    if (list) list.push(item);
    else byRun.set(item.runId, [item]);
  }

  const out = new Map<string, MessageContext<T>>();
  let lastUser = "";
  let sinceUser: T[] = [];
  let newestFirst: readonly T[] | null = none;
  for (const item of items) {
    if (!out.has(item.id)) {
      let tools: readonly T[];
      if (item.runId) tools = byRun.get(item.runId) ?? none;
      else {
        // Newest first, matching the backward walk in toolsBeforeAnswer.
        newestFirst ??= sinceUser.slice().reverse();
        tools = newestFirst;
      }
      out.set(item.id, {
        tools,
        retryText: item.role === "user" ? item.content.trim() : lastUser,
      });
    }
    if (item.role === "user") {
      lastUser = item.content.trim() || lastUser;
      sinceUser = [];
      newestFirst = none;
    } else if (item.role === "tool" && !item.approval) {
      sinceUser.push(item);
      newestFirst = null;
    }
  }
  return out;
}

/** Turn `[1]` into a link the renderer can highlight against source chip 1. */
export function linkCitations(content: string, sourceCount: number): string {
  if (sourceCount < 1) return content;
  const parts = content.split(/(```[\s\S]*?```)/g);
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(/\[(\d{1,2})\](?!\()/g, (match, raw: string) => {
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 1 || n > sourceCount) return match;
        return `[[${n}]](#source-${n})`;
      });
    })
    .join("");
}

export function toggleReaction(current: Reaction | null, next: Reaction): Reaction | null {
  return current === next ? null : next;
}

const REACTION_KEY = "agentos:reactions";

export function readReaction(id: string): Reaction | null {
  try {
    const raw = JSON.parse(localStorage.getItem(REACTION_KEY) ?? "{}") as Record<string, unknown>;
    const value = raw[id];
    return value === "up" || value === "down" ? value : null;
  } catch {
    return null;
  }
}

export function writeReaction(id: string, reaction: Reaction | null): void {
  try {
    const raw = JSON.parse(localStorage.getItem(REACTION_KEY) ?? "{}") as Record<string, unknown>;
    if (reaction) raw[id] = reaction;
    else delete raw[id];
    const entries = Object.entries(raw).filter(
      (entry): entry is [string, Reaction] => entry[1] === "up" || entry[1] === "down",
    );
    const kept = Object.fromEntries(entries.slice(-200));
    localStorage.setItem(REACTION_KEY, JSON.stringify(kept));
  } catch {
    // Ignore private-mode storage failures.
  }
}
