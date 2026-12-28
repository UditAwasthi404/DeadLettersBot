import { describe, expect, test } from "bun:test";
import {
  BRAND_THEMES,
  DEFAULT_BRAND_THEME,
  brandThemeLook,
  migrateBrandTheme,
} from "./brand-themes.ts";
import {
  DEFAULT_CHAT_BACKGROUND,
  DEFAULT_COMPANION_MARK,
  DEFAULT_PALETTE,
} from "./personalization.ts";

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

  test("picking a theme bundles palette, wallpaper, and companion mark", () => {
    expect(brandThemeLook("kitty")).toEqual({
      palette: DEFAULT_PALETTE,
      chatBackground: DEFAULT_CHAT_BACKGROUND,
      markId: DEFAULT_COMPANION_MARK,
    });
    expect(brandThemeLook("deadletter")).toEqual({
      palette: "monochrome",
      chatBackground: "paper-lines",
      markId: "letter-classic",
    });
    expect(brandThemeLook("ultron")).toEqual({
      palette: "ultron",
      chatBackground: "ultron-core",
      markId: "sentinel-classic",
      mode: "dark",
    });
  });

  test("migrates ultron-kitty and unknown values", () => {
    expect(migrateBrandTheme("ultron-kitty")).toBe("ultron");
    expect(migrateBrandTheme("ultron")).toBe("ultron");
    expect(migrateBrandTheme("glass")).toBe("glass");
    expect(migrateBrandTheme(null)).toBe("deadletter");
    expect(migrateBrandTheme("nope")).toBe("deadletter");
  });
});
