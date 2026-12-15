import { describe, expect, test } from "bun:test";
import {
  BRAND_THEMES,
  DEFAULT_BRAND_THEME,
  migrateBrandTheme,
} from "./brand-themes.ts";

describe("brand themes", () => {
  test("ships four themes and defaults to deadletter", () => {
    expect(BRAND_THEMES.map((theme) => theme.id)).toEqual([
      "deadletter",
      "kitty",
      "ultron",
      "glass",
    ]);
    expect(DEFAULT_BRAND_THEME).toBe("deadletter");
  });

  test("migrates ultron-kitty and unknown values", () => {
    expect(migrateBrandTheme("ultron-kitty")).toBe("ultron");
    expect(migrateBrandTheme("ultron")).toBe("ultron");
    expect(migrateBrandTheme("glass")).toBe("glass");
    expect(migrateBrandTheme(null)).toBe("deadletter");
    expect(migrateBrandTheme("nope")).toBe("deadletter");
  });
});
