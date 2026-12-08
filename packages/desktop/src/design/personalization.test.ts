import { describe, expect, test } from "bun:test";
import {
  applySpecialEdition,
  CHAT_BACKGROUNDS,
  COMPANION_MARKS,
  DEFAULT_CHAT_BACKGROUND,
  DEFAULT_COMPANION_MARK,
  DEFAULT_PALETTE,
  exitSpecialEdition,
  isChatBackgroundId,
  isCompanionMarkId,
  isPaletteId,
  isUltronSpecialEdition,
  PALETTES,
  seededCompanionMark,
  ULTRON_SPECIAL_PRESET,
} from "./personalization.ts";

const LEGACY_PALETTE_IDS = [
  "ink-blue",
  "graphite",
  "ocean",
  "matcha",
  "ember",
  "orchid",
  "citrus",
  "arctic",
  "sandstone",
  "neon-arcade",
  "forest",
  "mono-terminal",
] as const;

const LEGACY_BG_IDS = [
  "none",
  "soft-dots",
  "fine-grid",
  "diagonal-hatch",
  "paper-grain",
  "constellation",
  "soft-waves",
  "circuit",
  "rain-streaks",
  "leaf-silhouette",
  "horizon-bands",
  "noise-bloom",
] as const;

const LEGACY_MARK_IDS = [
  "kitty-classic",
  "kitty-wink",
  "kitty-blush",
  "kitty-smile",
  "fox",
  "owl",
  "bunny",
  "bear",
  "panda",
  "bird",
  "cloud",
  "spark-seal",
] as const;

describe("personalization catalogs", () => {
  test("exposes at least 10 of each personalization kind", () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(10);
    expect(CHAT_BACKGROUNDS.length).toBeGreaterThanOrEqual(10);
    expect(COMPANION_MARKS.length).toBeGreaterThanOrEqual(10);
  });

  test("keeps every previous catalog id (no removals)", () => {
    const paletteIds = new Set(PALETTES.map((entry) => entry.id));
    const bgIds = new Set(CHAT_BACKGROUNDS.map((entry) => entry.id));
    const markIds = new Set(COMPANION_MARKS.map((entry) => entry.id));
    for (const id of LEGACY_PALETTE_IDS) expect(paletteIds.has(id)).toBe(true);
    for (const id of LEGACY_BG_IDS) expect(bgIds.has(id)).toBe(true);
    for (const id of LEGACY_MARK_IDS) expect(markIds.has(id)).toBe(true);
  });

  test("includes Ultron special-edition ids", () => {
    expect(isPaletteId("ultron")).toBe(true);
    expect(isChatBackgroundId("ultron-core")).toBe(true);
    expect(isCompanionMarkId("ultron-cat")).toBe(true);
    expect(PALETTES.find((entry) => entry.id === "ultron")?.special).toBe(true);
    expect(isUltronSpecialEdition("ultron")).toBe(true);
    expect(isUltronSpecialEdition("ink-blue")).toBe(false);
  });

  test("keeps unique ids across each catalog", () => {
    const unique = (ids: string[]) => new Set(ids).size === ids.length;
    expect(unique(PALETTES.map((entry) => entry.id))).toBe(true);
    expect(unique(CHAT_BACKGROUNDS.map((entry) => entry.id))).toBe(true);
    expect(unique(COMPANION_MARKS.map((entry) => entry.id))).toBe(true);
  });

  test("defaults and guards accept catalog members", () => {
    expect(isPaletteId(DEFAULT_PALETTE)).toBe(true);
    expect(isChatBackgroundId(DEFAULT_CHAT_BACKGROUND)).toBe(true);
    expect(isCompanionMarkId(DEFAULT_COMPANION_MARK)).toBe(true);
    expect(isPaletteId("not-a-palette")).toBe(false);
    expect(isChatBackgroundId("not-a-bg")).toBe(false);
    expect(isCompanionMarkId("not-a-mark")).toBe(false);
  });

  test("seededCompanionMark is stable and in-catalog", () => {
    const first = seededCompanionMark("agent-alpha");
    const second = seededCompanionMark("agent-alpha");
    expect(first).toBe(second);
    expect(isCompanionMarkId(first)).toBe(true);
    expect(seededCompanionMark("agent-beta")).not.toBe(first);
  });

  test("applySpecialEdition + exit restores previous picks", () => {
    const previous = {
      palette: "ocean" as const,
      chatBackground: "circuit" as const,
      markId: "fox" as const,
      mode: "light" as const,
    };
    const { next, snapshot } = applySpecialEdition("ultron", previous);
    expect(next).toEqual(ULTRON_SPECIAL_PRESET);
    expect(snapshot).toEqual(previous);
    expect(exitSpecialEdition(snapshot)).toEqual(previous);
  });
});
