import { describe, expect, test } from "bun:test";
import {
  CHAT_BACKGROUNDS,
  COMPANION_MARKS,
  DEFAULT_CHAT_BACKGROUND,
  DEFAULT_COMPANION_MARK,
  DEFAULT_PALETTE,
  isChatBackgroundId,
  isCompanionMarkId,
  isPaletteId,
  PALETTES,
  seededCompanionMark,
} from "./personalization.ts";

describe("personalization catalogs", () => {
  test("exposes at least 10 of each personalization kind", () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(10);
    expect(CHAT_BACKGROUNDS.length).toBeGreaterThanOrEqual(10);
    expect(COMPANION_MARKS.length).toBeGreaterThanOrEqual(10);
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
});
