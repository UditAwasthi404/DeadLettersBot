import { describe, expect, test } from "bun:test";
import { judgeHostPostcondition, postconditionFor, postconditionHolds, reacquireTarget } from "./host-tracking.ts";

describe("host tracking", () => {
  test("reacquires a moved control by name and role", () => {
    const found = reacquireTarget(
      { name: "Save", role: "Button", mark: 3, x: 10, y: 10 },
      [{ id: 8, name: "Save", role: "Button", x: 40, y: 12 }],
    );
    expect(found.ok).toBe(true);
    if (found.ok) {
      expect(found.control.id).toBe(8);
      expect(found.moved).toBe(true);
    }
  });

  test("refuses an ambiguous label", () => {
    const found = reacquireTarget({ name: "Search" }, [
      { id: 1, name: "Search" },
      { id: 2, name: "Search" },
    ]);
    expect(found).toEqual({ ok: false, reason: "ambiguous" });
  });

  test("typing is judged by the field value, not by changed pixels", () => {
    const need = postconditionFor({ action: "type", element: "Search", text: "Alan" });
    expect(need.kind).toBe("value");
    expect(postconditionHolds(need, { pixelsChanged: true, value: "" })).toBe(false);
    expect(postconditionHolds(need, { value: "Alan Turing" })).toBe(true);
  });

  test("a readable field that missed the typed text fails even if pixels changed", () => {
    expect(
      judgeHostPostcondition(
        { action: "type", element: "Search", text: "Alan" },
        { draftText: "", elements: [{ name: "Search", value: "" }], pixelsChanged: true },
      ),
    ).toBe(false);
    expect(
      judgeHostPostcondition(
        { action: "type", element: "Search", text: "Alan" },
        { elements: [{ name: "Search", value: "Alan Turing" }] },
      ),
    ).toBe(true);
    expect(judgeHostPostcondition({ action: "type", element: "Search", text: "Alan" }, { ok: true })).toBe(null);
  });

  test("a click without toggle evidence stays undecided", () => {
    expect(judgeHostPostcondition({ action: "click", element: "Save" }, { ok: true, verified: true })).toBe(null);
  });
});
