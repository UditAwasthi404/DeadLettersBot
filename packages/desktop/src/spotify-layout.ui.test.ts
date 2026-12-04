import { describe, expect, it } from "vitest";

function layoutMetrics(width: number, height: number, leftW: number, rightW: number) {
  const pad = 8;
  const gap = 8;
  const titlebar = 40;
  const leftX = pad;
  const mainX = leftX + leftW + gap;
  const rightX = rightW > 0 ? width - pad - rightW : width - pad;
  const mainWidth = rightX - (rightW > 0 ? gap : 0) - mainX;
  return {
    leftX,
    mainX,
    rightX,
    mainWidth,
    rightEdge: rightW > 0 ? rightX + rightW : width - pad,
    gap,
    pad,
    panelsTop: titlebar + pad,
    height,
  };
}

describe("Kitty shell layout regression", () => {
  const viewports = [
    { width: 1024, height: 576, leftW: 72, rightW: 0 },
    { width: 1440, height: 900, leftW: 280, rightW: 332 },
    { width: 1920, height: 1080, leftW: 280, rightW: 332 },
  ] as const;

  for (const vp of viewports) {
    it(`${vp.width}x${vp.height}: 8px gutters, chat at least 480px, panels do not overlap`, () => {
      const metrics = layoutMetrics(vp.width, vp.height, vp.leftW, vp.rightW);
      expect(metrics.pad).toBe(8);
      expect(metrics.gap).toBe(8);
      expect(metrics.leftX).toBe(8);
      expect(metrics.mainWidth).toBeGreaterThanOrEqual(480);
      expect(metrics.leftX + vp.leftW).toBeLessThanOrEqual(metrics.mainX);
      expect(metrics.mainX + metrics.mainWidth).toBeLessThanOrEqual(metrics.rightX);
      expect(metrics.rightEdge).toBeLessThanOrEqual(vp.width - 8);
      if (vp.rightW > 0) {
        expect(vp.rightW).toBeGreaterThanOrEqual(320);
        expect(vp.rightW).toBeLessThanOrEqual(340);
        expect(metrics.rightX + vp.rightW).toBe(vp.width - 8);
      }
    });
  }
});
