import { describe, expect, it } from "vitest";
import { iconNames } from "./index.ts";

describe("icon set", () => {
  it("covers the chrome icons the app renders", () => {
    for (const name of [
      "MessageSquare",
      "Search",
      "Settings",
      "PanelLeft",
      "ArrowUp",
      "Trash2",
      "ShieldCheck",
      "Moon",
      "Sun",
      "X",
    ]) {
      expect(iconNames).toContain(name);
    }
    expect(iconNames.length).toBeGreaterThanOrEqual(70);
  });
});