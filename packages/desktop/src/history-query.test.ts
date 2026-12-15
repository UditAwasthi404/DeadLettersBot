import { describe, expect, test } from "bun:test";
import { historyPath, mergeSearchText } from "./history-query.ts";

describe("history search", () => {
  test("pages older turns with the server cursor", () => {
    expect(historyPath("chat 1")).toBe("/v1/conversations/chat%201/history?limit=100");
    expect(historyPath("chat", "2026-05-01T00:00:00.000Z")).toBe(
      "/v1/conversations/chat/history?limit=100&cursor=2026-05-01T00%3A00%3A00.000Z",
    );
  });

  test("keeps both the visible thread and older indexed text", () => {
    expect(mergeSearchText("latest", "older\nlatest")).toBe("older\nlatest");
    expect(mergeSearchText("", "older")).toBe("older");
    expect(mergeSearchText("latest", "")).toBe("latest");
    expect(mergeSearchText("visible now", "older page")).toBe("older page\nvisible now");
  });
});
