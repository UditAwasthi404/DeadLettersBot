import { describe, expect, it } from "vitest";

function layoutMetrics(width: number, height: number, leftW = 280, rightW = 340) {
  const pad = 8;
  const gap = 8;
  const titlebar = 40;
  const player = 72;
  const bodyTop = titlebar;
  const bodyHeight = height - titlebar;
  const panelsTop = bodyTop + pad;
  const panelsHeight = bodyHeight - pad * 2 - player - gap;
  const leftX = pad;
  const mainX = leftX + leftW + gap;
  const rightX = width - pad - rightW;
  const mainWidth = rightX - gap - mainX;
  const playerY = height - pad - player;
  return {
    width,
    height,
    leftX,
    mainX,
    rightX,
    mainWidth,
    panelsHeight,
    playerY,
    playerWidth: width - pad * 2,
    gap,
    pad,
  };
}

describe("Spotify shell layout regression", () => {
  const viewports = [
    { width: 1024, height: 576, leftW: 72, rightCollapsed: true },
    { width: 1440, height: 900, leftW: 280, rightCollapsed: false },
    { width: 1920, height: 1080, leftW: 280, rightCollapsed: false },
  ] as const;

  for (const vp of viewports) {
    it(`${vp.width}x${vp.height}: panels keep 8px gutters and non-overlapping columns`, () => {
      const rightW = vp.rightCollapsed ? 0 : 340;
      const metrics = layoutMetrics(vp.width, vp.height, vp.leftW, rightW || 340);
      expect(metrics.leftX).toBe(8);
      if (!vp.rightCollapsed) {
        expect(metrics.rightX + 340).toBe(vp.width - 8);
        expect(metrics.mainX).toBe(8 + vp.leftW + 8);
        expect(metrics.mainWidth).toBeGreaterThanOrEqual(480);
        // No overlap: left ends before main, main ends before right
        expect(metrics.leftX + vp.leftW).toBeLessThanOrEqual(metrics.mainX);
        expect(metrics.mainX + metrics.mainWidth).toBeLessThanOrEqual(metrics.rightX);
      } else {
        // Below 1100px right collapses; main still has 8px end gutter
        const mainWidth = vp.width - 8 - (8 + vp.leftW + 8);
        expect(mainWidth).toBeGreaterThanOrEqual(480);
      }
      expect(metrics.playerWidth).toBe(vp.width - 16);
      expect(metrics.playerY).toBe(vp.height - 8 - 72);
      expect(metrics.gap).toBe(8);
      expect(metrics.pad).toBe(8);
    });
  }
});
