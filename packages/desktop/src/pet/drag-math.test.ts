import { describe, expect, test } from "bun:test";
import { dragOffset, nextDragBounds } from "./drag-math.ts";

describe("pet drag math", () => {
  test("records cursor offset from window origin", () => {
    expect(dragOffset({ x: 420, y: 310 }, { x: 400, y: 280 })).toEqual({ x: 20, y: 30 });
  });

  test("rounds target position and keeps cached size", () => {
    const next = nextDragBounds(
      { x: 501.7, y: 244.2 },
      { x: 20.4, y: 30.1 },
      { width: 160, height: 160 },
      null,
    );
    expect(next).toEqual({ x: 481, y: 214, width: 160, height: 160 });
  });

  test("skips setBounds when rounded position is unchanged", () => {
    const previous = { x: 100, y: 200 };
    expect(
      nextDragBounds(
        { x: 120.4, y: 230.4 },
        { x: 20, y: 30 },
        { width: 160, height: 160 },
        previous,
      ),
    ).toBeNull();
  });

  test("returns new bounds when cursor crosses an integer boundary", () => {
    const next = nextDragBounds(
      { x: 121.6, y: 230 },
      { x: 20, y: 30 },
      { width: 330, height: 390 },
      { x: 100, y: 200 },
    );
    expect(next).toEqual({ x: 102, y: 200, width: 330, height: 390 });
  });
});
