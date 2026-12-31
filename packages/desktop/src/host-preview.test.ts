import { describe, expect, test } from "bun:test";
import {
  previewBlocksRequest,
  previewCaptureResult,
  previewEnabled,
  previewPrediction,
} from "./host-preview.ts";

describe("host preview", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(previewEnabled({})).toBe(false);
    expect(previewEnabled({ AGENTOS_HOST_PREVIEW: "1" })).toBe(true);
  });

  test("allows reads and blocks every mutating action", () => {
    expect(previewBlocksRequest({ action: "screenshot" })).toBe(false);
    expect(previewBlocksRequest({ action: "elements" })).toBe(false);
    expect(previewBlocksRequest({ action: "click", element: "Save" })).toBe(true);
    expect(previewBlocksRequest({ action: "type", text: "hello" })).toBe(true);
    expect(previewBlocksRequest({ action: "launch", target: "Notepad" })).toBe(true);
    expect(previewBlocksRequest({ action: "run", command: "Get-Date" })).toBe(true);
    expect(previewBlocksRequest({ action: "batch", actions: [{ action: "screenshot" }, { action: "click" }] })).toBe(true);
  });

  test("keeps the predicted target and marks a failed capture stale", () => {
    expect(previewPrediction({ action: "click", element: "Save", mark: 3 })).toEqual({
      action: "click",
      element: "Save",
      mark: 3,
    });
    const fresh = previewCaptureResult({ ok: true, data: "abc", width: 10, height: 8 }, null, 50);
    expect(fresh).toEqual({
      frame: { data: "abc", width: 10, height: 8, capturedAt: 50 },
      stale: false,
    });
    const stale = previewCaptureResult({ ok: false, error: "mask uncertain" }, fresh.frame, 80);
    expect(stale.stale).toBe(true);
    expect(stale.frame?.data).toBe("abc");
    expect(previewCaptureResult({ ok: false, error: "mask uncertain" }, null).frame).toBeNull();
  });
});
