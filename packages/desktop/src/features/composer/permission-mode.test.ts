import { describe, expect, it } from "bun:test";
import { permissionModeChoice, permissionModeFrom } from "./permission-mode.ts";

describe("permission mode", () => {
  it("treats the default bot as full control", () => {
    expect(permissionModeFrom(0, "always_allow")).toBe("full");
    expect(permissionModeChoice("full").label).toBe("Full control");
  });

  it("shows ask once, ask each time, and hand over from the saved level", () => {
    expect(permissionModeFrom(1, "always_allow")).toBe("once");
    expect(permissionModeFrom(2, "always_allow")).toBe("each");
    expect(permissionModeFrom(3, "always_allow")).toBe("handoff");
  });

  it("shows ask each time when this PC still asks, and blocked when the PC is off", () => {
    expect(permissionModeFrom(0, "always_confirm")).toBe("each");
    expect(permissionModeFrom(0, "never")).toBe("blocked");
  });
});
