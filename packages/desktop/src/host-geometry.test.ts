import { describe, expect, test } from "bun:test";
import { type HostDisplay, maskHostPasswordRects, modelPointToPointer } from "./host-computer.ts";
import {
  type HostTransform,
  createHostTransform,
  hostGeometryCacheKey,
  hostTransformForDisplay,
  hostTransformValid,
  sameHostDisplay,
} from "./host-geometry.ts";

const fixture = {
  origin: { x: -1920, y: 0 },
  display: { width: 1920, height: 1080 },
  scale: 1.5,
  crop: { x: 300, y: 150, w: 600, h: 300 },
  output: { width: 300, height: 150 },
};

function make(input: Parameters<typeof createHostTransform>[0]): HostTransform {
  const t = createHostTransform(input);
  if (!t) throw new Error("transform rejected");
  return t;
}

describe("geometry fixture", () => {
  const t = make(fixture);

  test("the crop center resolves to desktop physical (-1320, 300)", () => {
    expect(t.toPhysical({ x: 150, y: 75 })).toEqual({ x: -1320, y: 300 });
    expect(t.grabRect).toEqual({ x: -1620, y: 150, w: 600, h: 300 });
    expect(t.toCrop({ x: -1320, y: 300 })).toEqual({ x: 150, y: 75 });
  });

  test("DIP conversion happens after physical resolution", () => {
    expect(t.toDip({ x: 150, y: 75 })).toEqual({ x: -880, y: 200 });
    const withDip = make({ ...fixture, dipOrigin: { x: -1000, y: 0 } });
    expect(withDip.toDip({ x: 150, y: 75 })).toEqual({ x: -600, y: 200 });
  });

  test("a mask crossing a crop edge stays covered after rounding", () => {
    // Starts left of the crop and ends 1.2 physical pixels (0.6 crop pixels) inside.
    const masks = t.masksToCrop([{ x: -1700, y: 150 + 21, w: 81.2, h: 10.5 }]);
    expect(masks).toEqual([{ x: 0, y: 10, w: 1, h: 6 }]);
    const pixels = new Uint8Array(300 * 150 * 4).fill(200);
    expect(maskHostPasswordRects(pixels, 300, 150, masks ?? [])).toBe(1);
    for (let y = 10; y < 16; y++) expect(pixels[y * 300 * 4]).toBe(18);
    expect(pixels[(10 * 300 + 1) * 4]).toBe(200);
    expect(t.masksToCrop([{ x: -1021, y: 449, w: 50, h: 50 }])).toEqual([
      { x: 299, y: 149, w: 1, h: 1 },
    ]);
    expect(t.masksToCrop([{ x: -1900, y: 0, w: 10, h: 10 }])).toEqual([]);
    expect(t.masksToCrop([{ x: 0, y: 0, w: 0, h: 10 }])).toBeNull();
  });

  test("a scale or origin change invalidates the mapping", () => {
    const same = { origin: fixture.origin, display: fixture.display, scale: 1.5 };
    expect(hostTransformValid(t, same)).toBe(true);
    expect(hostTransformValid(t, { ...same, scale: 1.25 })).toBe(false);
    expect(hostTransformValid(t, { ...same, origin: { x: 0, y: 0 } })).toBe(false);
    expect(hostTransformValid(t, { ...same, display: { width: 1280, height: 720 } })).toBe(false);
  });

  test("changed browser zoom invalidates the mapping", () => {
    const zoomed = make({ ...fixture, zoom: 1.25 });
    const same = { origin: fixture.origin, display: fixture.display, scale: 1.5 };
    expect(hostTransformValid(zoomed, { ...same, zoom: 1.25 })).toBe(true);
    expect(hostTransformValid(zoomed, { ...same, zoom: 1.5 })).toBe(false);
  });
});

describe("rectangle mapping", () => {
  const t = make({ ...fixture, frame: { width: 1280, height: 720 } });

  test("maps both corners outward into the full frame", () => {
    // crop (1,1)-(4,4) => physical offset (302,152)-(308,158) => frame * 2/3
    expect(t.cropToFrame({ x: 1, y: 1, w: 3, h: 3 })).toEqual({ x: 201, y: 101, w: 5, h: 5 });
    expect(t.cropPointToFrame({ x: 150, y: 75 })).toEqual({ x: 400, y: 200 });
    expect(t.framePointToCrop({ x: 400, y: 200 })).toEqual({ x: 150, y: 75 });
  });

  test("clamps and rejects invalid spans", () => {
    expect(t.physicalToFrame({ x: -2000, y: -10, w: 110, h: 40 })).toEqual({ x: 0, y: 0, w: 20, h: 20 });
    expect(t.physicalToFrame({ x: 100, y: 0, w: 10, h: 10 })).toBeNull();
    for (const bad of [
      { x: 0, y: 0, w: 0, h: 5 },
      { x: 0, y: 0, w: 5, h: -1 },
      { x: Number.NaN, y: 0, w: 5, h: 5 },
      { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 5 },
    ]) {
      expect(t.cropToFrame(bad)).toBeNull();
      expect(t.physicalToFrame(bad)).toBeNull();
      expect(t.frameToGrab(bad)).toBeNull();
    }
  });

  test("maps frame areas back to grabbed pixels", () => {
    expect(t.frameToGrab({ x: 400, y: 200, w: 20, h: 10 })).toEqual({ x: 300, y: 150, w: 30, h: 15 });
    expect(t.grabToFrame({ x: 300, y: 150, w: 30, h: 15 })).toEqual({ x: 400, y: 200, w: 20, h: 10 });
  });

  test("rejects invalid transforms", () => {
    expect(createHostTransform({ ...fixture, scale: 0 })).toBeNull();
    expect(createHostTransform({ ...fixture, crop: { x: 1800, y: 0, w: 600, h: 100 } })).toBeNull();
    expect(createHostTransform({ ...fixture, crop: { x: 0, y: 0, w: 0, h: 100 } })).toBeNull();
    expect(createHostTransform({ ...fixture, output: { width: 0, height: 10 } })).toBeNull();
  });
});

describe("round trips", () => {
  for (const scale of [1, 1.25, 1.5, 2]) {
    for (const [px, py] of [
      [0, 0],
      [-1920, -300],
      [2560, 120],
    ] as const) {
      test(`scale ${scale} at (${px}, ${py})`, () => {
        const display: HostDisplay = {
          id: "d",
          index: 1,
          primary: false,
          dipX: Math.round(px / scale),
          dipY: Math.round(py / scale),
          dipWidth: 1920 / scale,
          dipHeight: 1080 / scale,
          scaleFactor: scale,
          physicalX: px,
          physicalY: py,
        };
        const t = hostTransformForDisplay(display, {
          region: { x: px + 240, y: py + 120, w: 960, h: 480 },
          output: { width: 480, height: 240 },
        });
        if (!t) throw new Error("transform rejected");
        expect(t.frame).toEqual({ width: 1280, height: 720 });
        const frame = {
          displayId: "d",
          displayIndex: 1,
          imageWidth: 1280,
          imageHeight: 720,
          dipX: display.dipX,
          dipY: display.dipY,
          dipWidth: display.dipWidth,
          dipHeight: display.dipHeight,
          scaleFactor: scale,
          physicalX: px,
          physicalY: py,
        };
        let trips = 0;
        for (const point of [
          { x: 30, y: 30 },
          { x: 240, y: 120 },
          { x: 450, y: 210 },
        ]) {
          const physical = t.toPhysical(point);
          const back = t.toCrop(physical);
          expect(back.x).toBeCloseTo(point.x, 6);
          expect(back.y).toBeCloseTo(point.y, 6);
          const model = t.cropPointToFrame(point);
          const pointer = modelPointToPointer(model.x, model.y, frame, "physical");
          expect(Math.abs(pointer.x - physical.x)).toBeLessThanOrEqual(1);
          expect(Math.abs(pointer.y - physical.y)).toBeLessThanOrEqual(1);
          const dip = t.toDip(point);
          expect(dip.x).toBeCloseTo(pointer.dipX, 4);
          expect(dip.y).toBeCloseTo(pointer.dipY, 4);
          trips++;
        }
        expect(trips).toBe(3);
        expect(sameHostDisplay(display, { ...display })).toBe(true);
        expect(sameHostDisplay(display, { ...display, scaleFactor: scale + 0.25 })).toBe(false);
      });
    }
  }
});

test("cache identity covers region, scale, origin, token, document and mask version", () => {
  const base = {
    region: { x: 1, y: 2, w: 3, h: 4 },
    scale: 1.5,
    origin: { x: 0, y: 0 },
    token: "w",
    document: "d",
    maskVersion: 2,
  };
  const key = hostGeometryCacheKey(base);
  expect(hostGeometryCacheKey({ ...base })).toBe(key);
  for (const patch of [
    { region: { x: 1, y: 2, w: 3, h: 5 } },
    { region: null },
    { scale: 2 },
    { origin: { x: -1, y: 0 } },
    { token: "x" },
    { document: "e" },
    { maskVersion: 3 },
  ]) {
    expect(hostGeometryCacheKey({ ...base, ...patch })).not.toBe(key);
  }
});
