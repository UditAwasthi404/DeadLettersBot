/**
 * Window look. Stored separately so brand, Night Mail, and frosted preferences
 * stay intact. New profiles start on Obsidian; existing profiles keep the look
 * they already had.
 */

import { disableNightMail, parseNightMailPreference, STORAGE_NIGHT_MAIL } from "./night-mail-preference.ts";

export const STORAGE_LOOK = "agentos:look";
export const STORAGE_SOFT_LOOK = "agentos:look-soft-migrated";

export type LookId = "obsidian" | "frosted" | "night-mail" | "classic";

export const LOOKS: readonly { id: LookId; label: string; hint: string }[] = [
  { id: "obsidian", label: "Obsidian", hint: "Soft, borderless dark workspace" },
  { id: "frosted", label: "Frosted", hint: "Soft glass desk" },
  { id: "night-mail", label: "Night Mail", hint: "Paper and night surfaces" },
  { id: "classic", label: "Classic", hint: "Saved brand theme" },
];

export function isLookId(value: string | null | undefined): value is LookId {
  return value === "obsidian" || value === "frosted" || value === "night-mail" || value === "classic";
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function detectLookInstall(store: Storage): "new" | "existing" {
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (!key || key === STORAGE_LOOK || key === STORAGE_NIGHT_MAIL) continue;
    if (key.startsWith("agentos:") || key.startsWith("dlb:")) return "existing";
  }
  return "new";
}

export function resolveLook(store: Storage | null = storage()): LookId {
  if (!store) return "obsidian";
  try {
    const stored = store.getItem(STORAGE_LOOK);
    if (isLookId(stored)) return stored;
    const nightMail = parseNightMailPreference(store.getItem(STORAGE_NIGHT_MAIL));
    if (nightMail?.enabled && nightMail.install === "existing") return "night-mail";
    if (store.getItem("agentos:brand-theme")) return "classic";
    if (detectLookInstall(store) === "existing") return "frosted";
  } catch {
    return "obsidian";
  }
  return "obsidian";
}

export function readStoredLook(): LookId {
  return resolveLook();
}

function persist(id: LookId): void {
  try {
    storage()?.setItem(STORAGE_LOOK, id);
  } catch {
    // The choice still applies for this session.
  }
}

function stripNightMailVisual(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.removeAttribute("data-theme-preview");
  root.removeAttribute("data-night-mail-state");
  root.removeAttribute("data-night-mail-mode");
  root.removeAttribute("data-night-mail-signal");
}

function notifyLook(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("agentos:look"));
}

export function applyLook(id: LookId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.look = id;
  if (id !== "night-mail") stripNightMailVisual();
  notifyLook();
}

export function writeLook(id: LookId): LookId {
  persist(id);
  if (id === "night-mail") {
    applyLook(id);
    return id;
  }
  disableNightMail();
  applyLook(id);
  return id;
}

/**
 * Move every profile onto the soft dark look once. Later choices are kept.
 * Call after Night Mail bootstrap and before the theme controller reads storage.
 */
export function migrateToSoftLook(store: Storage | null = storage()): boolean {
  if (!store) return false;
  try {
    if (store.getItem(STORAGE_SOFT_LOOK)) return false;
    store.setItem(STORAGE_SOFT_LOOK, "1");
    store.setItem("agentos:theme", "dark");
    store.setItem("agentos:theme-source", "dark");
  } catch {
    return false;
  }
  writeLook("obsidian");
  return true;
}

/** Call after Night Mail bootstrap and before first paint of the shell. */
export function bootstrapLook(): LookId {
  const store = storage();
  const stored = store?.getItem(STORAGE_LOOK) ?? null;
  const look = resolveLook(store);
  if (!isLookId(stored)) persist(look);
  if (look === "obsidian" && (!store || detectLookInstall(store) === "new")) {
    disableNightMail();
  }
  applyLook(look);
  return look;
}
