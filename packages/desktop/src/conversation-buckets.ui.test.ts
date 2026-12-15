import { describe, expect, it } from "vitest";
import {
  conversationBucket,
  dayDividerLabel,
  formatChatTimestamp,
  groupConversationsByBucket,
  type ConversationListItem,
} from "./conversation-buckets.ts";

describe("conversation buckets", () => {
  const now = new Date(2026, 4, 10, 15, 0, 0); // local May 10 2026

  function atLocal(daysAgo: number, hour = 12): Date {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, 0, 0);
  }

  it("labels thread dates as Today, Yesterday, or a short date", () => {
    expect(dayDividerLabel(atLocal(0, 9).toISOString(), now)).toBe("Today");
    expect(dayDividerLabel(atLocal(1, 9).toISOString(), now)).toBe("Yesterday");
    expect(dayDividerLabel(atLocal(40, 9).toISOString(), now)).toMatch(/Mar|Apr/);
    expect(dayDividerLabel(undefined, now)).toBeNull();
  });

  it("classifies today / yesterday / week / older", () => {
    expect(conversationBucket(atLocal(0, 8), now)).toBe("today");
    expect(conversationBucket(atLocal(1, 20), now)).toBe("yesterday");
    expect(conversationBucket(atLocal(5, 12), now)).toBe("week");
    expect(conversationBucket(atLocal(40, 12), now)).toBe("older");
  });

  it("groups and labels sidebar sections", () => {
    const items: ConversationListItem[] = [
      {
        id: "1",
        botId: "b",
        title: "Old",
        createdAt: atLocal(40).toISOString(),
        updatedAt: atLocal(40).toISOString(),
      },
      {
        id: "2",
        botId: "b",
        title: "Today",
        createdAt: atLocal(0, 10).toISOString(),
        updatedAt: atLocal(0, 10).toISOString(),
      },
    ];
    const groups = groupConversationsByBucket(items, now);
    expect(groups.map((group) => group.label)).toEqual(["Today", "Older"]);
    expect(groups[0]?.items[0]?.id).toBe("2");
  });

  it("formats compact sidebar timestamps", () => {
    expect(formatChatTimestamp(new Date(now.getTime() - 30_000), now)).toBe("now");
    expect(formatChatTimestamp(new Date(now.getTime() - 12 * 60_000), now)).toBe("12m");
    expect(formatChatTimestamp(new Date(now.getTime() - 2 * 60 * 60_000), now)).toBe("2h");
    expect(formatChatTimestamp(atLocal(1, 9), now)).toMatch(/^[A-Z][a-z]{2}$/);
  });
});
