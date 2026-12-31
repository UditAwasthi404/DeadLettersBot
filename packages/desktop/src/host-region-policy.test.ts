import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  HOST_REGION_MAX_AGE_MS,
  type HostRegionCandidate,
  decideHostRegion,
  hostRegionEscalation,
  parseHostRegionControlId,
} from "./host-region-policy.ts";

const viewport = { x: -1920, y: 0, w: 1920, h: 1080 };
const candidate: HostRegionCandidate = {
  kind: "control",
  id: "7",
  rect: { x: -1500, y: 300, w: 120, h: 40 },
  trusted: true,
  ageMs: 500,
};
const decide = (patch: Partial<Parameters<typeof decideHostRegion>[0]> = {}) =>
  decideHostRegion({
    enabled: true,
    viewport,
    hint: { kind: "control", id: "7" },
    candidate,
    padding: 0,
    ...patch,
  });

describe("host region policy", () => {
  test("is byte-identical to the tools copy and has no imports", () => {
    const here = readFileSync(new URL("./host-region-policy.ts", import.meta.url));
    const there = readFileSync(new URL("../../tools/src/host-region-policy.ts", import.meta.url));
    expect(here.equals(there)).toBe(true);
    expect(here.toString()).not.toMatch(/^import /m);
  });

  test("crops to a trusted fresh rectangle", () => {
    expect(decide()).toEqual({ mode: "region", rect: candidate.rect, reason: "region" });
  });

  test("padding stays inside the viewport", () => {
    const out = decide({ padding: 20, candidate: { ...candidate, rect: { x: -1910, y: 10, w: 100, h: 40 } } });
    expect(out.mode === "region" && out.rect).toEqual({ x: -1920, y: 0, w: 130, h: 70 });
  });

  test("falls back to a full read", () => {
    const cases: Array<[Parameters<typeof decide>[0], string]> = [
      [{ enabled: false }, "region_disabled"],
      [{ groundingFailed: true }, "grounding_failed"],
      [{ hint: null }, "region_missing"],
      [{ candidate: null }, "region_missing"],
      [{ candidate: { ...candidate, id: "8" } }, "region_missing"],
      [{ candidate: { ...candidate, kind: "pane" } }, "region_missing"],
      [{ candidate: { ...candidate, trusted: false } }, "region_untrusted"],
      [{ candidate: { ...candidate, ageMs: HOST_REGION_MAX_AGE_MS + 1 } }, "region_stale"],
      [{ candidate: { ...candidate, ageMs: -1 } }, "region_stale"],
      [{ candidate: { ...candidate, rect: { x: 0, y: 0, w: 0, h: 10 } } }, "region_invalid"],
      [{ candidate: { ...candidate, rect: { x: -100, y: 0, w: 200, h: 100 } } }, "region_clipped"],
      [{ candidate: { ...candidate, rect: { x: -1900, y: 10, w: 1880, h: 1040 } } }, "region_too_large"],
    ];
    for (const [patch, reason] of cases) expect(decide(patch)).toEqual({ mode: "full", reason } as any);
  });

  test("escalates clipped, conflicting and empty reads", () => {
    const crop = { x: 100, y: 100, w: 400, h: 300 };
    const viewport = { x: 0, y: 0, w: 1920, h: 1080 };
    expect(hostRegionEscalation({ crop, viewport, lines: [{ x: 150, y: 150, w: 100, h: 20 }] })).toBeNull();
    expect(hostRegionEscalation({ crop, viewport, lines: [] })).toBe("region_empty");
    expect(hostRegionEscalation({ crop, viewport, lines: [], controls: 1 })).toBeNull();
    expect(hostRegionEscalation({ crop, viewport, lines: [{ x: 150, y: 150, w: 100, h: 20, clipped: true }] })).toBe("region_clipped");
    expect(hostRegionEscalation({ crop, viewport, lines: [{ x: 400, y: 150, w: 100, h: 20 }] })).toBe("region_clipped");
    expect(hostRegionEscalation({ crop, viewport, lines: [{ x: 150, y: 150, w: 100, h: 20 }], conflicts: 1 })).toBe("region_conflict");
    expect(hostRegionEscalation({ crop, viewport, lines: [], controls: 1, failed: true })).toBe("region_failed");
    // The display edge itself is not a crop cut.
    const edge = { x: -1920, y: 100, w: 400, h: 300 };
    expect(hostRegionEscalation({ crop: edge, viewport, lines: [{ x: -1920, y: 150, w: 100, h: 20 }] })).toBeNull();
  });

  test("only mark ids name a control", () => {
    expect(parseHostRegionControlId("12")).toBe(12);
    expect(parseHostRegionControlId("mark-12")).toBe(12);
    expect(parseHostRegionControlId("mark:12")).toBe(12);
    for (const bad of ["", "0", "Save", "10,10,50,50", "-1", "1.5"]) {
      expect(parseHostRegionControlId(bad)).toBeNull();
    }
  });
});
