import { describe, expect, test } from "bun:test";
import {
  clearHistoryPath,
  findMessage,
  historyPath,
  mergeSearchText,
  prependHistory,
  readHistoryPage,
  searchMessages,
} from "./history-query.ts";

describe("history search", () => {
  test("pages a bot's older turns with the server cursor", () => {
    expect(historyPath("bot 1")).toBe("/v1/bots/bot%201/history?limit=100");
    expect(historyPath("bot", "2026-05-01T00:00:00.000Z")).toBe(
      "/v1/bots/bot/history?limit=100&cursor=2026-05-01T00%3A00%3A00.000Z",
    );
    expect(clearHistoryPath("bot")).toBe("/v1/bots/bot/history");
  });

  test("reads a history page", () => {
    expect(readHistoryPage({ items: [1], nextCursor: "c" })).toEqual({ items: [1], cursor: "c" });
    expect(readHistoryPage({ items: [] })).toEqual({ items: [], cursor: "" });
    expect(readHistoryPage({ error: "nope" })).toBeNull();
  });

  test("finds messages newest first and skips tool output", () => {
    const items = [
      { id: "1", role: "user", content: "Invoice one", runId: "r1" },
      { id: "2", role: "tool", content: "invoice", runId: "r1" },
      { id: "3", role: "assistant", content: "Found the invoice", runId: "r1" },
      { id: "live", role: "assistant", content: "Found the invoice", runId: "r1" },
    ];
    expect(searchMessages(items, "INVOICE").map((item) => item.id)).toEqual(["live", "1"]);
    expect(searchMessages(items, " ")).toEqual([]);
    expect(findMessage(items.slice(0, 3), items[3] as (typeof items)[0])?.id).toBe("3");
  });

  test("prepends older messages once", () => {
    const a = { id: "a", role: "user" };
    const b = { id: "b", role: "user" };
    expect(prependHistory([a, b], [b])).toEqual([a, b]);
  });

  test("keeps both the visible thread and older indexed text", () => {
    expect(mergeSearchText("latest", "older\nlatest")).toBe("older\nlatest");
    expect(mergeSearchText("", "older")).toBe("older");
    expect(mergeSearchText("latest", "")).toBe("latest");
    expect(mergeSearchText("visible now", "older page")).toBe("older page\nvisible now");
  });
});
