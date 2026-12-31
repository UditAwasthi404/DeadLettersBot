import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { HostRegionCandidate } from "./host-region-policy.ts";
import { hostScreenshotPolicy } from "./host-screenshot-policy.ts";

const viewport = { width: 1280, height: 720 };
const region: HostRegionCandidate = {
  kind: "pane",
  id: "pane-1",
  rect: { x: 100, y: 100, w: 400, h: 300 },
  trusted: true,
  ageMs: 100,
};

describe("host screenshot policy regions", () => {
  test("shares the desktop policy byte for byte", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const here = readFileSync(join(dir, "host-region-policy.ts"), "utf8");
    const there = readFileSync(join(dir, "../../desktop/src/host-region-policy.ts"), "utf8");
    expect(here).toBe(there);
  });

  test("choosing OCR or vision may crop a trusted region", () => {
    for (const grounding of ["ocr", "vision"] as const) {
      const out = hostScreenshotPolicy({ grounding, viewport, region });
      expect(out.mode).toBe("roi");
      expect(out.crop).toEqual({ x: 100, y: 100, width: 400, height: 300 });
    }
  });

  test("failed grounding forces a full frame", () => {
    for (const grounding of ["ocr", "vision", "uia"] as const) {
      const out = hostScreenshotPolicy({ grounding, groundingFailed: true, viewport, region });
      expect(out.mode).toBe("full");
      expect(out.crop).toBeNull();
    }
  });

  test("never invents a center crop", () => {
    expect(hostScreenshotPolicy({ grounding: "human", viewport }).mode).toBe("full");
    expect(
      hostScreenshotPolicy({ grounding: "vision", viewport, marks: [{ x: 10, y: 10, width: 20, height: 20 }] }).mode,
    ).toBe("full");
    for (const bad of [
      { ...region, trusted: false },
      { ...region, ageMs: 10 * 60_000 },
      { ...region, rect: { x: 1200, y: 0, w: 300, h: 100 } },
    ]) {
      expect(hostScreenshotPolicy({ grounding: "vision", viewport, region: bad })).toMatchObject({
        mode: "full",
        crop: null,
      });
    }
  });

  test("explicit screenshots stay full", () => {
    expect(hostScreenshotPolicy({ grounding: "vision", explicitScreenshot: true, viewport, region }).mode).toBe("full");
  });
});
