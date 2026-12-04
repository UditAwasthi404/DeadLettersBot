import { describe, expect, test } from "bun:test";
import { clearContourPathCache, generateContourPaths } from "./contour-gen.ts";

describe("contour generator", () => {
  test("emits nested organic paths for a seeded field", () => {
    clearContourPathCache();
    const paths = generateContourPaths({
      width: 400,
      height: 300,
      cols: 20,
      rows: 14,
      levels: 8,
      seed: 2026,
    });
    expect(paths.length).toBeGreaterThan(5);
    expect(paths.every((path) => path.d.startsWith("M "))).toBe(true);
    expect(paths.some((path) => path.d.includes(" L "))).toBe(true);
  });

  test("is deterministic for the same seed", () => {
    clearContourPathCache();
    const a = generateContourPaths({ seed: 99, levels: 7, cols: 16, rows: 12 });
    const b = generateContourPaths({ seed: 99, levels: 7, cols: 16, rows: 12 });
    expect(a.map((path) => path.d)).toEqual(b.map((path) => path.d));
  });
});
