import { describe, expect, test } from "bun:test";
import {
  conversationTranscriptScope,
  forkedTurnState,
  transcriptFromSteps,
  turnsBeforeRun,
} from "./conversation-fork.ts";

describe("conversation fork", () => {
  test("scopes a chat transcript away from the legacy bot blob", () => {
    expect(conversationTranscriptScope(null)).toBe("conversation");
    expect(conversationTranscriptScope("abc")).toBe("chat-abc");
  });

  test("keeps turns before the edited run and drops the run itself", () => {
    const rows = [
      { runId: "a", createdAt: new Date("2026-05-01T00:00:00Z") },
      { runId: "b", createdAt: new Date("2026-05-02T00:00:00Z") },
      { runId: "c", createdAt: new Date("2026-05-03T00:00:00Z") },
    ];
    expect(turnsBeforeRun(rows, "b")?.map((row) => row.runId)).toEqual(["a"]);
    expect(turnsBeforeRun(rows, "a")).toEqual([]);
    expect(turnsBeforeRun(rows, "missing")).toBeNull();
  });

  test("does not copy a live turn as pending", () => {
    expect(forkedTurnState("pending")).toBe("cancelled");
    expect(forkedTurnState("running")).toBe("cancelled");
    expect(forkedTurnState("settled")).toBe("settled");
    expect(forkedTurnState("error")).toBe("error");
  });

  test("seeds the branch from the last copied step", () => {
    expect(
      transcriptFromSteps([
        { index: 0, modelMessages: [{ role: "user", content: "earlier" }] },
        { index: 2, modelMessages: [{ role: "assistant", content: "done" }] },
        { index: 1, modelMessages: [{ role: "user", content: "mid" }] },
      ]),
    ).toEqual([{ role: "assistant", content: "done" }]);
    expect(transcriptFromSteps([])).toEqual([]);
  });
});
