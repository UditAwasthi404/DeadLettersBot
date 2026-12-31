import { describe, expect, test } from "bun:test";
import { acceptLiveProposal, liveControlEnabled } from "./live-control.ts";

describe("live control gate", () => {
  test("stays off unless both flags are exactly 1", () => {
    expect(liveControlEnabled({ AGENTOS_GEMINI_LIVE: "1" })).toBe(false);
    expect(liveControlEnabled({ AGENTOS_GEMINI_LIVE: "1", AGENTOS_GEMINI_LIVE_CONTROL: "1" })).toBe(true);
  });

  test("refuses a partial spoken proposal", () => {
    expect(
      acceptLiveProposal(
        [{ eventType: "output.transcript.delta", text: "Click", source: "model", status: "interim" }],
        { AGENTOS_GEMINI_LIVE: "1", AGENTOS_GEMINI_LIVE_CONTROL: "1" },
      ),
    ).toEqual({ ok: false, reason: "partial or interrupted replies cannot trigger input" });
  });
});
