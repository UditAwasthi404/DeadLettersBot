import { describe, expect, test } from "bun:test";
import { composeLiveFrame, compositePointToDesktop } from "./live-frame.ts";

describe("combined live sources", () => {
  test("a fake webcam button is never a desktop click", () => {
    const frame = composeLiveFrame({ screen: true, camera: true });
    const desktop = { width: 1920, height: 1080 };
    expect(compositePointToDesktop({ x: frame.camera!.x + 20, y: frame.camera!.y + 20 }, frame, desktop)).toBeNull();
    expect(compositePointToDesktop({ x: 40, y: 40 }, frame, desktop)).not.toBeNull();
  });
});
