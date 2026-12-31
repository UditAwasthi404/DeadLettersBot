import { createHash } from "node:crypto";
import {
  BUCKETS,
  type BlobStore,
  type Database,
  type ModelMessage,
  bots,
  turns,
} from "@agentos/shared";
import { asc, eq, like, sql } from "drizzle-orm";

/** Each bot keeps one model transcript, matching its single conversation. */
export const BOT_TRANSCRIPT_SCOPE = "conversation";
export const BOT_TRANSCRIPT_FILE = "messages.json";

/** Turns that belong to the bot's own conversation, excluding external channel threads. */
export const personalTurn = sql`(${turns.input}->>'channelThread') IS NULL`;

export function channelThreadId(provider: string, threadKey: string): string {
  return `${provider}:${createHash("sha256").update(threadKey).digest("hex").slice(0, 24)}`;
}

/** Blob scope for a turn's transcript. Only external channel threads are kept apart. */
export function transcriptScope(channelThread?: string | null): string {
  if (!channelThread) return BOT_TRANSCRIPT_SCOPE;
  return `channel-${channelThread.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80)}`;
}

export function transcriptKey(
  blob: Pick<BlobStore, "conversationKey">,
  accountId: string,
  botId: string,
  channelThread?: string | null,
): string {
  return blob.conversationKey(accountId, botId, transcriptScope(channelThread), BOT_TRANSCRIPT_FILE);
}

const OLDER_CONTEXT_CHARS = 12_000;
const OLDER_MESSAGE_CHARS = 1_500;

function plainExchange(messages: readonly ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = typeof message.content === "string" ? message.content.trim() : "";
    if (!text) continue;
    const content =
      text.length > OLDER_MESSAGE_CHARS ? `${text.slice(0, OLDER_MESSAGE_CHARS)}…` : text;
    const previous = out.at(-1);
    if (previous?.role === message.role) previous.content = `${previous.content}\n\n${content}`;
    else out.push({ role: message.role, content });
  }
  // Keep only finished exchanges so the joined transcript stays well formed.
  while (out.length && out[0]?.role !== "user") out.shift();
  while (out.length && out.at(-1)?.role !== "assistant") out.pop();
  return out;
}

/**
 * Join per-chat transcripts (oldest first) into one. The newest is kept whole;
 * older ones contribute a bounded amount of plain dialogue.
 */
export function mergeLegacyTranscripts(
  transcripts: readonly (readonly ModelMessage[])[],
  budget = OLDER_CONTEXT_CHARS,
): ModelMessage[] {
  const filled = transcripts.filter((messages) => messages.length > 0);
  const newest = filled.at(-1);
  if (!newest) return [];
  const older: ModelMessage[] = [];
  let used = 0;
  for (let index = filled.length - 2; index >= 0; index -= 1) {
    const exchange = plainExchange(filled[index] ?? []);
    if (!exchange.length) continue;
    const size = exchange.reduce((sum, message) => sum + message.content.length, 0);
    if (used + size > budget) break;
    used += size;
    older.unshift(...exchange);
  }
  return [...older, ...newest];
}

type LegacyRow = { accountId: string; botId: string; key: string | null; channelThread?: string };

/** Group legacy per-chat transcript keys by destination, ordered by last activity. */
export function groupLegacyTranscripts(
  rows: readonly LegacyRow[],
  destination: (row: LegacyRow) => string,
): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.key) continue;
    const target = destination(row);
    const keys = (groups.get(target) ?? []).filter((key) => key !== row.key);
    keys.push(row.key);
    groups.set(target, keys);
  }
  return groups;
}

/** One-time move of per-chat transcripts into each bot's single transcript. */
export async function migrateLegacyTranscripts(db: Database, blob: BlobStore): Promise<number> {
  const legacy = like(turns.checkpointRootId, "%/chat-%/messages.json");
  const rows = await db
    .select({
      accountId: bots.accountId,
      botId: turns.botId,
      key: turns.checkpointRootId,
      input: turns.input,
    })
    .from(turns)
    .innerJoin(bots, eq(bots.id, turns.botId))
    .where(legacy)
    .orderBy(asc(sql`coalesce(${turns.settledAt}, ${turns.createdAt})`));
  if (!rows.length) return 0;
  const groups = groupLegacyTranscripts(
    rows.map((row) => ({ ...row, channelThread: row.input.channelThread })),
    (row) => transcriptKey(blob, row.accountId, row.botId, row.channelThread),
  );
  for (const [target, keys] of groups) {
    const transcripts: ModelMessage[][] = [];
    for (const key of keys.slice(-12)) {
      const raw = await blob.get(BUCKETS.conversationBlobs, key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(new TextDecoder().decode(raw)) as unknown;
        if (Array.isArray(parsed)) transcripts.push(parsed as ModelMessage[]);
      } catch {
        // A damaged legacy transcript is skipped; its turns remain in history.
      }
    }
    const merged = mergeLegacyTranscripts(transcripts);
    if (merged.length)
      await blob.put(BUCKETS.conversationBlobs, target, JSON.stringify(merged), "application/json");
    for (const key of keys)
      await db.update(turns).set({ checkpointRootId: target }).where(eq(turns.checkpointRootId, key));
  }
  return groups.size;
}
