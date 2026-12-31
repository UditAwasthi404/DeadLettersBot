import { describe, expect, test } from "bun:test";
import type { ModelMessage } from "@agentos/shared";
import {
  channelThreadId,
  groupLegacyTranscripts,
  mergeLegacyTranscripts,
  transcriptKey,
  transcriptScope,
} from "./bot-transcript.ts";

const blob = { conversationKey: (...parts: string[]) => parts.join("/") };
const chat = (text: string): ModelMessage[] => [
  { role: "user", content: `ask ${text}` },
  { role: "assistant", content: `answer ${text}` },
];

describe("bot transcript", () => {
  test("a bot has one transcript", () => {
    expect(transcriptKey(blob, "a", "b")).toBe("a/b/conversation/messages.json");
    expect(transcriptScope(undefined)).toBe("conversation");
  });

  test("channel threads are stable and isolated", () => {
    const id = channelThreadId("slack", "C1:123.4");
    expect(channelThreadId("slack", "C1:123.4")).toBe(id);
    expect(channelThreadId("slack", "C1:999")).not.toBe(id);
    expect(transcriptKey(blob, "a", "b", id)).not.toBe(transcriptKey(blob, "a", "b"));
    expect(transcriptScope("../x/y")).not.toContain("/");
  });

  test("legacy chats merge oldest first and keep the newest intact", () => {
    const newest: ModelMessage[] = [
      { role: "user", content: "go" },
      { role: "tool", content: "result", toolCallId: "1" },
    ];
    const older: ModelMessage[] = [
      { role: "user", content: "ask old" },
      { role: "assistant", content: "" },
      { role: "tool", content: "noise", toolCallId: "0" },
      { role: "assistant", content: "answer old" },
    ];
    expect(mergeLegacyTranscripts([older, [], newest])).toEqual([...chat("old"), ...newest]);
    expect(mergeLegacyTranscripts([])).toEqual([]);
  });

  test("older context is bounded", () => {
    expect(mergeLegacyTranscripts([chat("one"), chat("two"), chat("three")], 20)).toEqual([
      ...chat("two"),
      ...chat("three"),
    ]);
  });

  test("legacy keys are ordered by last activity", () => {
    const row = (key: string, botId = "b") => ({ accountId: "a", botId, key });
    const groups = groupLegacyTranscripts([row("x"), row("y"), row("x"), row("z", "c")], (r) => r.botId);
    expect(groups.get("b")).toEqual(["y", "x"]);
    expect(groups.get("c")).toEqual(["z"]);
  });
});
