import { describe, expect, test } from "bun:test";
import { liveScreenGate, maskedFrameMayLeave } from "./live-screen.ts";

describe("live screen gate", () => {
  test("refuses capture while Live is off or host control is off", () => {
    expect(liveScreenGate({}, true).ok).toBe(false);
    expect(liveScreenGate({ AGENTOS_GEMINI_LIVE: "1" }, false)).toEqual({
      ok: false,
      error: "host control is off, so the screen was not captured",
    });
    expect(liveScreenGate({ AGENTOS_GEMINI_LIVE: "1" }, true)).toEqual({ ok: true });
  });

  test("refuses an uncertain or oversized frame", () => {
    expect(maskedFrameMayLeave({ maskOk: false, jpegBytes: 1000 }).ok).toBe(false);
    expect(maskedFrameMayLeave({ maskOk: true, jpegBytes: 200_000 }).ok).toBe(false);
    expect(maskedFrameMayLeave({ maskOk: true, jpegBytes: 40_000 })).toEqual({ ok: true });
  });
});
