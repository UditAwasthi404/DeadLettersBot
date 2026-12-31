/** Pure date buckets for the conversation sidebar (Today / Yesterday / …). */

export type ConversationBucketId = "today" | "yesterday" | "week" | "older";

export type ConversationListItem = {
  id: string;
  botId: string;
  title: string;
  titleSource?: "auto" | "user";
  createdAt: string;
  updatedAt: string;
};

// Building an Intl formatter per call is costly when every sidebar row re-renders.
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const monthDayFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function conversationBucket(
  updatedAt: string | Date,
  now: Date = new Date(),
): ConversationBucketId {
  const date = updatedAt instanceof Date ? updatedAt : new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return "older";

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfYesterday = new Date(startOfToday);
  startOfYesterday.setDate(startOfYesterday.getDate() - 1);
  const startOfWeek = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - 6);

  if (date >= startOfToday) return "today";
  if (date >= startOfYesterday) return "yesterday";
  if (date >= startOfWeek) return "week";
  return "older";
}

/** Thread date divider: Today, Yesterday, or a short calendar date. */
export function dayDividerLabel(iso: string | undefined, now: Date = new Date()): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  const start = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate());
  const days = Math.round((start(now).getTime() - start(date).getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return monthDayFormat.format(date);
}

export const CONVERSATION_BUCKET_LABELS: Record<ConversationBucketId, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "Previous 7 days",
  older: "Older",
};

export function groupConversationsByBucket<T extends ConversationListItem>(
  items: readonly T[],
  now: Date = new Date(),
): Array<{ id: ConversationBucketId; label: string; items: T[] }> {
  const buckets: Record<ConversationBucketId, T[]> = {
    today: [],
    yesterday: [],
    week: [],
    older: [],
  };
  const sorted = [...items].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  for (const item of sorted) {
    buckets[conversationBucket(item.updatedAt, now)].push(item);
  }
  return (["today", "yesterday", "week", "older"] as const)
    .filter((id) => buckets[id].length > 0)
    .map((id) => ({ id, label: CONVERSATION_BUCKET_LABELS[id], items: buckets[id] }));
}

/** Compact relative timestamp for sidebar chat rows ("2h", "Mon"). */
export function formatChatTimestamp(updatedAt: string | Date, now: Date = new Date()): string {
  const date = updatedAt instanceof Date ? updatedAt : new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return "";

  const diffMs = Math.max(0, now.getTime() - date.getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;

  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfWeek = new Date(startOfToday);
  startOfWeek.setDate(startOfWeek.getDate() - 6);
  if (date >= startOfWeek) {
    return weekdayFormat.format(date);
  }

  return monthDayFormat.format(date);
}
