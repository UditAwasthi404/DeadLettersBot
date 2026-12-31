import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { bootstrapNightMail, clearNightMailSession } from "./night-mail-preference.ts";
import {
  STORAGE_LOOK,
  bootstrapLook,
  detectLookInstall,
  migrateToSoftLook,
  resolveLook,
  writeLook,
} from "./look-preference.ts";

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      get length() {
        return store.size;
      },
      key: (index: number) => [...store.keys()][index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    },
  });
  clearNightMailSession();
});

afterEach(() => clearNightMailSession());

describe("look preference", () => {
  test("defaults a new profile to obsidian", () => {
    bootstrapNightMail();
    expect(detectLookInstall(localStorage)).toBe("new");
    expect(bootstrapLook()).toBe("obsidian");
    expect(store.get(STORAGE_LOOK)).toBe("obsidian");
  });

  test("keeps an existing frosted profile when no look is stored", () => {
    store.set("agentos:theme", "dark");
    bootstrapNightMail();
    expect(resolveLook(localStorage)).toBe("frosted");
  });

  test("restores a saved brand theme as classic", () => {
    store.set("agentos:brand-theme", "kitty");
    bootstrapNightMail();
    expect(resolveLook(localStorage)).toBe("classic");
  });

  test("keeps an explicit stored look", () => {
    store.set(STORAGE_LOOK, "frosted");
    store.set("agentos:brand-theme", "kitty");
    expect(resolveLook(localStorage)).toBe("frosted");
  });

  test("moves a profile to the soft dark look only once", () => {
    store.set(STORAGE_LOOK, "night-mail");
    store.set("agentos:theme", "light");
    store.set("agentos:theme-source", "system");
    bootstrapNightMail();
    expect(migrateToSoftLook()).toBe(true);
    expect(bootstrapLook()).toBe("obsidian");
    expect(store.get("agentos:theme")).toBe("dark");
    expect(store.get("agentos:theme-source")).toBe("dark");
    writeLook("frosted");
    expect(migrateToSoftLook()).toBe(false);
    expect(bootstrapLook()).toBe("frosted");
  });

  test("writeLook persists the choice", () => {
    bootstrapNightMail();
    expect(writeLook("classic")).toBe("classic");
    expect(store.get(STORAGE_LOOK)).toBe("classic");
  });
});
