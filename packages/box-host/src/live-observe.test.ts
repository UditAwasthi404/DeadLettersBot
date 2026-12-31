import { describe, expect, test } from "bun:test";
import { liveProposalMayDispatch, observeLiveEvents } from "./live-observe.ts";

describe("live transcript observer", () => {
  test("keeps the two-sentence interruption as a failed partial answer", () => {
    const observation = observeLiveEvents([
      { eventType: "output.transcript.delta", text: "The button says LEM", source: "model", transcriptId: "t1", status: "interim" },
      { eventType: "output.interrupted", transcriptId: "t1", interrupted: true },
      { eventType: "output.transcript.delta", text: "The camera shows a red circle.", source: "model", transcriptId: "t2", status: "final" },
      { eventType: "output.transcript.stop", transcriptId: "t2", status: "final" },
    ]);
    expect(observation.interrupted).toBe(true);
    expect(observation.complete).toBe(false);
    expect(observation.transcriptIds).toEqual(["t1", "t1", "t2", "t2"]);
    expect(liveProposalMayDispatch(observation, true)).toBe(false);
  });

  test("a continuous question can complete with both answers", () => {
    const observation = observeLiveEvents([
      {
        eventType: "output.transcript.delta",
        text: "The screen button says LEMON and the camera shows a red circle.",
        source: "model",
        transcriptId: "t3",
        status: "final",
      },
      { eventType: "output.transcript.stop", transcriptId: "t3", status: "final" },
    ]);
    expect(observation.complete).toBe(true);
    expect(observation.modelAnswers.join(" ")).toContain("LEMON");
    expect(observation.modelAnswers.join(" ")).toContain("red circle");
    expect(observation.userSpeech).toEqual([]);
  });

  test("user speech is not treated as a model answer", () => {
    const observation = observeLiveEvents([
      { eventType: "output.transcript.delta", text: "What is on the button?", source: "user", transcriptId: "u1", status: "final" },
    ]);
    expect(observation.userSpeech).toEqual(["What is on the button?"]);
    expect(observation.modelAnswers).toEqual([]);
    expect(liveProposalMayDispatch(observation, true)).toBe(false);
  });
});
