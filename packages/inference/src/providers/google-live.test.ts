import { describe, expect, test } from "bun:test";
import {
  GEMINI_LIVE_MODEL,
  geminiLiveEnabled,
  liveAudioAppend,
  liveClientConfig,
  liveCreateBody,
  liveVideoAppend,
} from "./google-live.ts";

describe("gemini live protocol", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(geminiLiveEnabled({})).toBe(false);
    expect(geminiLiveEnabled({ AGENTOS_GEMINI_LIVE: "1" })).toBe(true);
  });

  test("creates a non-stored gemini-live-1 guide session", () => {
    const body = liveCreateBody({ guideOnly: true });
    expect(body.model).toBe(GEMINI_LIVE_MODEL);
    expect(body.store).toBe(false);
    expect(body.system_instruction).toContain("Guide only");
  });

  test("media events carry payloads and the client config omits the API key", () => {
    expect(liveAudioAppend("abc").event_type).toBe("input.audio.append");
    expect(liveVideoAppend("xyz")).toEqual({
      event_type: "input.video.append",
      mime_type: "image/jpeg",
      data: "xyz",
      stream_id: "screen",
    });
    const client = liveClientConfig("interactions/1", "auth_tokens/demo");
    expect(JSON.stringify(client)).not.toContain("GEMINI");
    expect(client.model).toBe("gemini-live-1");
  });
});
