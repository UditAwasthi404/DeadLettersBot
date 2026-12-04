import { describe, expect, test } from "bun:test";
import { buildRunWrappedStats, formatDuration } from "./run-wrapped.ts";

describe("buildRunWrappedStats", () => {
  test("derives sites, actions, modalities and status from the action log", () => {
    const stats = buildRunWrappedStats(
      [
        {
          id: "1",
          role: "user",
          content: "Fill the form",
          runId: "run-a",
        },
        {
          id: "2",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "navigate", url: "https://www.example.com/form" }),
          runId: "run-a",
        },
        {
          id: "3",
          role: "tool",
          toolName: "Computer result",
          content: JSON.stringify({ ok: true }),
          runId: "run-a",
          modality: "screenshot",
        },
        {
          id: "4",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "type", query: "Name" }),
          runId: "run-a",
        },
        {
          id: "5",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "type", query: "Email" }),
          runId: "run-a",
        },
        {
          id: "6",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "type", query: "Address" }),
          runId: "run-a",
        },
        {
          id: "7",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "type", query: "City" }),
          runId: "run-a",
        },
        {
          id: "8",
          role: "tool",
          toolName: "WriteFile",
          content: JSON.stringify({ path: "/tmp/notes.txt" }),
          runId: "run-a",
        },
        {
          id: "9",
          role: "tool",
          toolName: "BrowserNavigate",
          content: JSON.stringify({ url: "https://docs.example.org/help" }),
          runId: "run-a",
          modality: "text",
        },
        {
          id: "x",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "click" }),
          runId: "other-run",
        },
      ],
      "run-a",
      { startedAt: 1_000, endedAt: 13_000, tokensSaved: 420 },
    );

    expect(stats).not.toBeNull();
    expect(stats?.actionCount).toBe(7);
    expect(stats?.sites).toEqual(["example.com", "docs.example.org"]);
    expect(stats?.screenshotReads).toBe(1);
    expect(stats?.textReads).toBe(1);
    expect(stats?.filesMade).toEqual(["notes.txt"]);
    expect(stats?.tokensSaved).toBe(420);
    expect(stats?.durationMs).toBe(12_000);
    expect(stats?.statusLabel).toBe("Form Whisperer");
  });

  test("never invents tokens when usage is missing", () => {
    const stats = buildRunWrappedStats(
      [
        {
          id: "1",
          role: "tool",
          toolName: "Computer",
          content: JSON.stringify({ action: "screenshot" }),
          runId: "run-b",
          modality: "screenshot",
        },
      ],
      "run-b",
    );
    expect(stats?.tokensSaved).toBeNull();
    expect(formatDuration(null)).toBe("—");
  });

  test("returns null when the run id is absent from the log", () => {
    expect(buildRunWrappedStats([{ id: "1", role: "user", content: "hi", runId: "a" }], "missing")).toBeNull();
  });
});
