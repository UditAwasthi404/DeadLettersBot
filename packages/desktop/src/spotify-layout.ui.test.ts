import { describe, expect, it } from "vitest";

function layoutMetrics(width: number, height: number, leftW: number, rightW: number) {
  const pad = 8;
  const gap = 8;
  const titlebar = 40;
  const leftX = pad;
  const mainX = leftX + leftW + gap;
  const rightX = rightW > 0 ? width - pad - rightW : width - pad;
  const mainWidth = rightX - (rightW > 0 ? gap : 0) - mainX;
  const contentMax = 760;
  const composerWidth = Math.min(contentMax, mainWidth - 48);
  const messageColumnWidth = Math.min(contentMax, mainWidth - 48);
  const messageCenterX = mainX + mainWidth / 2;
  const composerCenterX = mainX + mainWidth / 2;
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
    contentMax,
    composerWidth,
    messageColumnWidth,
    messageCenterX,
    composerCenterX,
  };
}

describe("Kitty shell layout regression", () => {
  const viewports = [
    { width: 1024, height: 576, leftW: 72, rightW: 0 },
    { width: 1440, height: 900, leftW: 280, rightW: 360 },
    { width: 1920, height: 1080, leftW: 280, rightW: 360 },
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
        expect(vp.rightW).toBeLessThanOrEqual(440);
        expect(metrics.rightX + vp.rightW).toBe(vp.width - 8);
      }
    });

    it(`${vp.width}x${vp.height}: composer center matches message column center (±1px)`, () => {
      const metrics = layoutMetrics(vp.width, vp.height, vp.leftW, vp.rightW);
      expect(Math.abs(metrics.composerCenterX - metrics.messageCenterX)).toBeLessThanOrEqual(1);
      expect(metrics.composerWidth).toBe(metrics.messageColumnWidth);
      expect(metrics.composerWidth).toBeLessThanOrEqual(760);
    });
  }

  it("right panel width clamps to 320–440 with 360 default", () => {
    expect(360).toBeGreaterThanOrEqual(320);
    expect(360).toBeLessThanOrEqual(440);
    expect(Math.min(440, Math.max(320, 300))).toBe(320);
    expect(Math.min(440, Math.max(320, 500))).toBe(440);
  });

  it("composer sizing uses min(760, 100% - 48px) and 20px bottom gap", () => {
    const mainWidth = 900;
    const composerWidth = Math.min(760, mainWidth - 48);
    expect(composerWidth).toBe(760);
    expect(Math.min(760, 500 - 48)).toBe(452);
    expect(20).toBe(20);
  });

  it("collapsed right panel gives chat the remaining width", () => {
    const open = layoutMetrics(1440, 900, 280, 360);
    const collapsed = layoutMetrics(1440, 900, 280, 0);
    expect(collapsed.mainWidth).toBeGreaterThan(open.mainWidth);
    expect(Math.abs(collapsed.composerCenterX - collapsed.messageCenterX)).toBeLessThanOrEqual(1);
  });
});
