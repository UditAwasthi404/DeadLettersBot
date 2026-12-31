import { useEffect, useSyncExternalStore } from "react";

const key = "agentos:kitty-color";
const changed = "kitty-color-change";
export const defaultFur = "#d6cbff";

function readColor(storageKey: string, fallback = defaultFur) {
  try {
    const value = localStorage.getItem(storageKey);
    if (value && /^#[a-f\d]{6}$/i.test(value)) return value;
  } catch {
    // Restricted sessions use the default.
  }
  return fallback;
}

export function botFur(botId: string) {
  return readColor(kittyKey(botId), readColor(key + ":legacy", readColor(key)));
}

function kittyKey(botId: string) {
  return key + ":bot:" + botId;
}

export function saveNewBotFur(botId: string, color: string) {
  if (!botId || !/^#[a-f\d]{6}$/i.test(color)) return;
  const slot = kittyKey(botId);
  if (localStorage.getItem(slot) === null) localStorage.setItem(slot, color);
}

export function updateBotFur(botId: string, color: string) {
  if (!botId || !/^#[a-f\d]{6}$/i.test(color)) throw new Error("Invalid Kitty color.");
  localStorage.setItem(kittyKey(botId), color);
  window.dispatchEvent(new Event(changed));
}

function subscribe(update: () => void) {
  window.addEventListener(changed, update);
  window.addEventListener("storage", update);
  return () => {
    window.removeEventListener(changed, update);
    window.removeEventListener("storage", update);
  };
}

const activeColor = () => readColor(key);

export function useKittyColor() {
  return useSyncExternalStore(subscribe, activeColor, () => defaultFur);
}

// The companion mirrors only the active color. Older bots inherit the old preference.
export function useActiveKitty(botId: string) {
  const color = useSyncExternalStore(subscribe, () => botFur(botId), () => defaultFur);
  useEffect(() => {
    if (!botId) return;
    try {
      const legacy = key + ":legacy";
      if (localStorage.getItem(legacy) === null) localStorage.setItem(legacy, activeColor());
      localStorage.setItem(key, color);
      document.documentElement.dataset.kittyColor = color;
      window.dispatchEvent(new Event(changed));
    } catch {
      // Allow chat to open when storage is restricted.
    }
  }, [botId, color]);
}
