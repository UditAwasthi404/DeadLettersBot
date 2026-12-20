import { describe, expect, it } from "vitest";
import {
  type TranscriptItem,
  activityHeadline,
  activitySummaryLabel,
  deduplicateTranscriptItems,
  friendlyHost,
  groupTranscript,
  liveSteps,
  nextDebouncedLabel,
  summarizeToolContent,
  windowRange,
} from "./chat-transcript.ts";

const tool = (id: string, name: string, content: string, runId = "run1"): TranscriptItem => ({
  id,
  role: "tool",
  toolName: name,
  content,
  runId,
});

describe("groupTranscript turn grouping", () => {
  it("deduplicates repeated history rows by id and role", () => {
    const rows = deduplicateTranscriptItems([
      { id: "u1", role: "user", content: "hello" },
      { id: "u1", role: "user", content: "hello" },
      { id: "u1", role: "assistant", content: "hello" },
    ]);
    expect(rows).toHaveLength(2);
  });

  it("folds tool → narration → tool → final into 1 activity + 1 message", () => {
    const rows = groupTranscript([
      { id: "u", role: "user", content: "do it" },
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      { id: "n", role: "assistant", content: "Now I'll open the page…", runId: "run1" },
      tool("b", "Computer", JSON.stringify({ action: "navigate", url: "https://github.com/x" })),
      { id: "m", role: "assistant", content: "All done — the file is saved.", runId: "run1" },
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["message", "activity", "message"]);
    const activity = rows[1];
    expect(activity?.kind).toBe("activity");
    if (activity?.kind === "activity") {
      expect(activity.steps).toHaveLength(3);
      expect(activity.status).toBe("done");
    }
    expect(rows[2]).toMatchObject({ kind: "message", item: { id: "m" } });
  });

  it("keeps one activity when an approval sits mid-turn", () => {
    const rows = groupTranscript([
      { id: "u", role: "user", content: "do it" },
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      {
        id: "p",
        role: "tool",
        toolName: "Approval required",
        content: "Run rm",
        runId: "run1",
        approval: { actionId: "1", permissionLevel: 2 },
      },
      tool("b", "Computer", JSON.stringify({ action: "type", text: "hi" })),
      { id: "m", role: "assistant", content: "Finished the cleanup.", runId: "run1" },
    ]);
    const kinds = rows.map((row) => row.kind);
    expect(kinds.filter((kind) => kind === "activity")).toHaveLength(1);
    expect(kinds).toContain("approval");
    expect(kinds.at(-1)).toBe("message");
    const activity = rows.find((row) => row.kind === "activity");
    if (activity?.kind === "activity") {
      expect(activity.steps.map((step) => step.id)).toEqual(["a", "b"]);
    }
  });

  it("surfaces WriteFile artifacts as file rows outside activity", () => {
    const file = {
      name: "jvm_vs_jre.txt",
      path: "/home/agent/jvm_vs_jre.txt",
      sizeBytes: 42,
      mimeType: "text/plain",
      attachmentId: "22222222-2222-2222-2222-222222222222",
    };
    const rows = groupTranscript([
      { id: "u", role: "user", content: "write a note" },
      tool("a", "Computer", JSON.stringify({ action: "snapshot" })),
      {
        id: "f",
        role: "tool",
        toolName: "WriteFile result",
        content: JSON.stringify({ ok: true, ...file }),
        runId: "run1",
        file,
      },
      { id: "m", role: "assistant", content: "Created the comparison file.", runId: "run1" },
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["message", "activity", "file", "message"]);
    const fileRow = rows.find((row) => row.kind === "file");
    expect(fileRow?.kind === "file" && fileRow.item.file?.name).toBe("jvm_vs_jre.txt");
  });

  it("yields a live row while the turn is running", () => {
    const rows = groupTranscript(
      [
        { id: "u", role: "user", content: "search" },
        tool("a", "SearchWeb", JSON.stringify({ query: "cats" })),
      ],
      { activeRunId: "run1", liveLabel: "Searching the web…" },
    );
    expect(rows.map((row) => row.kind)).toEqual(["message", "activity"]);
    const activity = rows[1];
    expect(activity?.kind).toBe("activity");
    if (activity?.kind === "activity") {
      expect(activity.status).toBe("live");
      expect(activity.label).toMatch(/Search/i);
    }
  });

  it("yields a finished summary line with duration", () => {
    const rows = groupTranscript(
      [
        { id: "u", role: "user", content: "go" },
        tool("a", "Computer", JSON.stringify({ action: "click", query: "Go" })),
        tool("b", "Computer result", JSON.stringify({ ok: true })),
        { id: "m", role: "assistant", content: "Done with the click.", runId: "run1" },
      ],
      { durationMs: 42_000 },
    );
    const activity = rows.find((row) => row.kind === "activity");
    expect(activity?.kind).toBe("activity");
    if (activity?.kind === "activity") {
      expect(activity.status).toBe("done");
      expect(activity.label).toBe("Worked for 42s · 2 steps");
      expect(activity.durationMs).toBe(42_000);
    }
  });

  it("keeps short endTurn=true replies as bubbles while a live turn continues", () => {
    const rows = groupTranscript(
      [
        { id: "u", role: "user", content: "hi" },
        {
          id: "a",
          role: "assistant",
          content: "Quick check.",
          runId: "run1",
          endTurn: true,
        },
      ],
      { activeRunId: "run1", liveLabel: "Thinking…" },
    );
    expect(rows.map((row) => row.kind)).toEqual(["message", "message", "activity"]);
    expect(rows[1]).toMatchObject({ kind: "message", item: { id: "a" } });
    const live = rows[2];
    expect(live?.kind).toBe("activity");
    if (live?.kind === "activity") expect(live.status).toBe("live");
  });

  it("folds endTurn=false narration into the activity", () => {
    const rows = groupTranscript([
      { id: "u", role: "user", content: "do it" },
      {
        id: "n",
        role: "assistant",
        content: "Looking now…",
        runId: "run1",
        endTurn: false,
      },
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      {
        id: "m",
        role: "assistant",
        content: "Saved the file successfully.",
        runId: "run1",
        endTurn: true,
      },
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["message", "activity", "message"]);
    const activity = rows[1];
    if (activity?.kind === "activity") {
      expect(activity.steps.map((step) => step.id)).toEqual(["n", "a"]);
    }
  });

  it("uses per-item durationMs on finished activity steps after reload", () => {
    const rows = groupTranscript([
      { id: "u", role: "user", content: "go" },
      {
        id: "a",
        role: "tool",
        toolName: "Computer",
        content: "{}",
        runId: "run1",
        durationMs: 12_000,
      },
      {
        id: "m",
        role: "assistant",
        content: "Here is the result table.",
        runId: "run1",
        endTurn: true,
        durationMs: 12_000,
      },
    ]);
    const activity = rows.find((row) => row.kind === "activity");
    expect(activity?.kind).toBe("activity");
    if (activity?.kind === "activity") {
      expect(activitySummaryLabel(activity.steps, "done", 12_000)).toBe("Worked for 12s · 1 step");
    }
  });
});

describe("labels and debounce", () => {
  it("shows domain only for navigate and friendly search verbs", () => {
    expect(friendlyHost("https://www.github.com/foo/bar")).toBe("github.com");
    expect(
      summarizeToolContent(
        "Computer",
        JSON.stringify({ action: "navigate", url: "https://github.com/microsoft/playwright" }),
      ),
    ).toBe("Opening github.com…");
    expect(summarizeToolContent("SearchWeb", JSON.stringify({ query: "Ada" }))).toBe(
      "Searching “Ada”",
    );
    expect(activityLabelCheck()).toBe(true);
  });

  it("debounces labels: keep ≥600ms then jump to latest", () => {
    const first = nextDebouncedLabel({
      shown: "Thinking…",
      pending: "Opening github.com…",
      shownAt: 1000,
      now: 1200,
      minMs: 600,
    });
    expect(first.shown).toBe("Thinking…");
    expect(first.pending).toBe("Opening github.com…");
    expect(first.waitMs).toBe(400);

    const second = nextDebouncedLabel({
      shown: "Thinking…",
      pending: "Typing…",
      shownAt: 1000,
      now: 1700,
      minMs: 600,
    });
    expect(second.shown).toBe("Typing…");
    expect(second.pending).toBeNull();
    expect(second.waitMs).toBe(0);
  });

  it("names a finished group without the old capsule event count phrasing", () => {
    const headline = activityHeadline([
      tool("a", "Computer", JSON.stringify({ action: "click", query: "Save" })),
      tool("b", "Computer result", JSON.stringify({ ok: true })),
    ]);
    expect(headline).toMatch(/Clicking/);
    expect(activitySummaryLabel([tool("a", "Computer", "{}"), tool("b", "Computer result", "{}")], "stopped")).toMatch(
      /Stopped after 2 steps/,
    );
  });

  it("keeps the latest rows when the reader is following the bottom", () => {
    const range = windowRange(100, 0, 400, 80, 4, true);
    expect(range.end).toBe(100);
    expect(range.start).toBe(100 - Math.ceil(400 / 80) - 4);
    expect(range.paddingBottom).toBe(0);
  });

  it("turns tool starts and results into a live timeline", () => {
    const rows = liveSteps(
      [
        tool("a", "SearchWeb", JSON.stringify({ query: "IND vs SL score" })),
        tool("b", "SearchWeb result", JSON.stringify({ error: "Page blocked, trying another source" }), "run1"),
        tool("c", "Computer", JSON.stringify({ action: "navigate", url: "https://www.espncricinfo.com" })),
      ],
      "Opening espncricinfo.com…",
    );
    expect(rows.map((row) => row.state)).toEqual(["failed", "running"]);
    expect(rows[0]?.label).toMatch(/Page blocked/);
    expect(rows[1]?.label).toMatch(/espncricinfo/);
  });

  it("shows Thinking while a run has no tool rows yet", () => {
    expect(liveSteps([], "Thinking…")).toEqual([
      { id: "thinking", label: "Thinking…", state: "running" },
    ]);
  });

  it("windows from the scroll offset when the reader looks upward", () => {
    const range = windowRange(100, 800, 400, 80, 2, false);
    expect(range.start).toBe(Math.floor(800 / 80) - 2);
    expect(range.end).toBeLessThan(100);
    expect(range.paddingTop).toBe(range.start * 80);
  });
});

function activityLabelCheck(): boolean {
  return !summarizeToolContent(
    "Computer",
    JSON.stringify({ action: "navigate", url: "https://example.com/very/long/path" }),
  ).includes("/very/");
}
