import { describe, expect, it } from "vitest";
import {
  assertContained16x9,
  containRect,
  DEFAULT_FRAME_HEIGHT,
  DEFAULT_FRAME_WIDTH,
  mapPointToFrame,
} from "./screen-fit.ts";

const WINDOWS = [
  { w: 1024, h: 576 },
  { w: 1280, h: 720 },
  { w: 1440, h: 900 },
  { w: 1920, h: 1080 },
  { w: 2560, h: 1080 },
  { w: 900, h: 1440 },
] as const;

describe("containRect", () => {
  it("keeps the 1920x1080 frame fully inside every window at 16:9", () => {
    for (const win of WINDOWS) {
      const fit = containRect(win.w, win.h, DEFAULT_FRAME_WIDTH, DEFAULT_FRAME_HEIGHT);
      expect(assertContained16x9(fit, win.w, win.h)).toBe(true);
      expect(fit.x + fit.width).toBeLessThanOrEqual(win.w + 0.5);
      expect(fit.y + fit.height).toBeLessThanOrEqual(win.h + 0.5);
      expect(fit.x).toBeGreaterThanOrEqual(-0.5);
      expect(fit.y).toBeGreaterThanOrEqual(-0.5);
    }
  });

  it("letterboxes ultrawide and tall windows without cropping", () => {
    const wide = containRect(2560, 1080, 1920, 1080);
    expect(wide.height).toBeCloseTo(1080, 5);
    expect(wide.width).toBeCloseTo(1920, 5);
    expect(wide.x).toBeCloseTo((2560 - 1920) / 2, 5);

    const tall = containRect(900, 1440, 1920, 1080);
    expect(tall.width).toBeCloseTo(900, 5);
    expect(tall.height).toBeCloseTo((900 * 9) / 16, 5);
    expect(tall.y).toBeGreaterThan(0);
  });
});

describe("mapPointToFrame", () => {
  it("maps the fitted bottom-right corner to (1919, 1079)", () => {
    for (const win of WINDOWS) {
      const fit = containRect(win.w, win.h, DEFAULT_FRAME_WIDTH, DEFAULT_FRAME_HEIGHT);
      const frameRect = {
        left: fit.x,
        top: fit.y,
        width: fit.width,
        height: fit.height,
      };
      const mapped = mapPointToFrame(
        frameRect.left + frameRect.width - 0.5,
        frameRect.top + frameRect.height - 0.5,
        frameRect,
        DEFAULT_FRAME_WIDTH,
        DEFAULT_FRAME_HEIGHT,
      );
      expect(mapped).not.toBeNull();
      expect(Math.round(mapped!.x)).toBe(1919);
      expect(Math.round(mapped!.y)).toBe(1079);
    }
  });

  it("rejects clicks in the letterbox gutter", () => {
    const fit = containRect(1440, 900, 1920, 1080);
    const frameRect = { left: fit.x, top: fit.y, width: fit.width, height: fit.height };
    expect(mapPointToFrame(1, 1, frameRect, 1920, 1080)).toBeNull();
  });
});
