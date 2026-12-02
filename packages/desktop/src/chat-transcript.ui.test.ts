import { describe, expect, it } from "vitest";
import {
  type TranscriptItem,
  activityHeadline,
  groupTranscript,
  summarizeToolContent,
  windowRange,
} from "./chat-transcript.ts";

const tool = (id: string, name: string, content: string): TranscriptItem => ({
  id,
  role: "tool",
  toolName: name,
  content,
});

describe("groupTranscript", () => {
  it("folds consecutive tool events into one activity row and keeps approvals", () => {
    const rows = groupTranscript([
      { id: "u", role: "user", content: "do it" },
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      tool("b", "Computer result", JSON.stringify({ ok: true })),
      {
        id: "p",
        role: "tool",
        toolName: "Approval required",
        content: "Run rm",
        approval: { actionId: "1", permissionLevel: 2 },
      },
      { id: "m", role: "assistant", content: "Done" },
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["message", "activity", "approval", "message"]);
    const activity = rows[1];
    expect(activity?.kind).toBe("activity");
    if (activity?.kind === "activity") expect(activity.steps).toHaveLength(2);
  });

  it("summarizes a tool payload as one line instead of JSON", () => {
    const line = summarizeToolContent(
      "Computer",
      JSON.stringify({ action: "type", query: "Email", text: "ada@example.com" }, null, 2),
    );
    expect(line).toBe("Typing in “Email”");
    expect(line.includes("{")).toBe(false);
  });

  it("names a group by the latest action and the event count", () => {
    const headline = activityHeadline([
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      tool("b", "Computer result", JSON.stringify({ ok: true })),
      tool("c", "Computer", JSON.stringify({ action: "click", query: "Save" })),
    ]);
    expect(headline).toBe("Clicking “Save” · 3 events");
  });

  it("keeps the latest rows when the reader is following the bottom", () => {
    const range = windowRange(100, 0, 400, 80, 4, true);
    expect(range.end).toBe(100);
    expect(range.start).toBe(100 - Math.ceil(400 / 80) - 4);
    expect(range.paddingBottom).toBe(0);
  });

  it("windows from the scroll offset when the reader looks upward", () => {
    const range = windowRange(100, 800, 400, 80, 2, false);
    expect(range.start).toBe(Math.floor(800 / 80) - 2);
    expect(range.end).toBeLessThan(100);
    expect(range.paddingTop).toBe(range.start * 80);
  });
});
