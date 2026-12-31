import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  STORAGE_NIGHT_MAIL,
  applyNightMail,
  bootstrapNightMail,
  cancelNightMailPreview,
  clearNightMailSession,
  disableNightMail,
  getNightMailState,
  parseNightMailPreference,
  resetNightMail,
  startNightMailPreview,
  updateNightMail,
} from "./night-mail-preference.ts";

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

describe("night mail preference", () => {
  test("defaults new installations to night mail and remembers that", () => {
    expect(bootstrapNightMail()).toMatchObject({ enabled: true, install: "new" });
    store.set("agentos:left-w", "280");
    expect(bootstrapNightMail()).toMatchObject({ enabled: true, install: "new" });
  });

  test("leaves existing profiles on their current theme", () => {
    store.set("agentos:brand-theme", "kitty");
    expect(bootstrapNightMail()).toMatchObject({ enabled: false, install: "existing" });
    expect(store.get("agentos:brand-theme")).toBe("kitty");
    expect(bootstrapNightMail().enabled).toBe(false);
  });

  test("treats an earlier onboarding record as an existing profile", () => {
    store.set("dlb:onboarding", "done");
    expect(bootstrapNightMail().enabled).toBe(false);
  });

  test("does not enable night mail from a corrupt record", () => {
    store.set(STORAGE_NIGHT_MAIL, "{nope");
    expect(bootstrapNightMail()).toMatchObject({ enabled: false, install: "existing" });
    expect(parseNightMailPreference("[]")).toBeNull();
  });

  test("previews without persisting", () => {
    store.set("agentos:theme", "dark");
    bootstrapNightMail();
    const before = store.get(STORAGE_NIGHT_MAIL);
    startNightMailPreview("light");
    expect(getNightMailState().preview).toBe("light");
    expect(store.get(STORAGE_NIGHT_MAIL)).toBe(before);
    cancelNightMailPreview();
    expect(getNightMailState().preview).toBeNull();
    applyNightMail();
    expect(parseNightMailPreference(store.get(STORAGE_NIGHT_MAIL) ?? null)?.enabled).toBe(true);
    disableNightMail();
    expect(getNightMailState().preference.enabled).toBe(false);
  });

  test("reset restores night mail defaults and keeps unrelated preferences", () => {
    const unrelated = {
      "agentos:brand-theme": "kitty",
      "agentos:palette": "ocean",
      "agentos:chat-bg": "soft-waves",
      "agentos:companion-mark": "kitty-wink",
      "agentos:size-settings": '{"uiScale":1.25}',
      "agentos:theme": "light",
      "agentos:right-w": "400",
    };
    for (const [key, value] of Object.entries(unrelated)) store.set(key, value);
    bootstrapNightMail();
    updateNightMail({ inspectorWidth: 999, signalLine: false });
    expect(getNightMailState().preference.inspectorWidth).toBe(480);

    expect(resetNightMail()).toMatchObject({
      enabled: true,
      inspectorWidth: 360,
      signalLine: true,
      install: "existing",
    });
    for (const [key, value] of Object.entries(unrelated)) expect(store.get(key)).toBe(value);
    expect(store.size).toBe(Object.keys(unrelated).length + 1);
  });
});
