/**
 * Night Mail preference. Stored under its own key so brand, wallpaper,
 * companion and size preferences are never rewritten by this module.
 */

export const STORAGE_NIGHT_MAIL = "agentos:night-mail";
export const NIGHT_MAIL_THEME = "night-mail";

export const NIGHT_MAIL_INSPECTOR_MIN = 320;
export const NIGHT_MAIL_INSPECTOR_MAX = 480;

export type NightMailInstall = "new" | "existing";
export type NightMailMode = "light" | "dark";

export type NightMailPreference = {
  version: 1;
  enabled: boolean;
  /** Whether this profile was new or already in use when Night Mail arrived. */
  install: NightMailInstall;
  inspectorWidth: number;
  signalLine: boolean;
  offerDismissed: boolean;
};

export const NIGHT_MAIL_DEFAULTS = {
  enabled: true,
  inspectorWidth: 360,
  signalLine: true,
} as const;

const FALLBACK: NightMailPreference = {
  version: 1,
  enabled: false,
  install: "existing",
  inspectorWidth: NIGHT_MAIL_DEFAULTS.inspectorWidth,
  signalLine: NIGHT_MAIL_DEFAULTS.signalLine,
  offerDismissed: false,
};

export function clampInspectorWidth(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value))
    return NIGHT_MAIL_DEFAULTS.inspectorWidth;
  return Math.round(Math.min(NIGHT_MAIL_INSPECTOR_MAX, Math.max(NIGHT_MAIL_INSPECTOR_MIN, value)));
}

export function parseNightMailPreference(raw: string | null): NightMailPreference | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const source = value as Record<string, unknown>;
    if (typeof source.enabled !== "boolean") return null;
    return {
      version: 1,
      enabled: source.enabled,
      install: source.install === "new" ? "new" : "existing",
      inspectorWidth: clampInspectorWidth(source.inspectorWidth),
      signalLine:
        typeof source.signalLine === "boolean" ? source.signalLine : NIGHT_MAIL_DEFAULTS.signalLine,
      offerDismissed: source.offerDismissed === true,
    };
  } catch {
    return null;
  }
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readStoredNightMail(): NightMailPreference | null {
  try {
    return parseNightMailPreference(storage()?.getItem(STORAGE_NIGHT_MAIL) ?? null);
  } catch {
    return null;
  }
}

/** Any earlier app preference means this profile predates Night Mail. */
export function detectNightMailInstall(store: Storage): NightMailInstall {
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (!key || key === STORAGE_NIGHT_MAIL) continue;
    if (key.startsWith("agentos:") || key.startsWith("dlb:")) return "existing";
  }
  return "new";
}

export type NightMailState = {
  preference: NightMailPreference;
  /** True once the app shell has started Night Mail. */
  ready: boolean;
  /** Temporary whole-window preview. Never persisted. */
  preview: NightMailMode | null;
};

let state: NightMailState = { preference: FALLBACK, ready: false, preview: null };
const listeners = new Set<() => void>();

function publish(next: NightMailState): void {
  state = next;
  syncNightMailRoot(state);
  for (const listener of listeners) listener();
}

function persist(preference: NightMailPreference): void {
  try {
    storage()?.setItem(STORAGE_NIGHT_MAIL, JSON.stringify(preference));
  } catch {
    // The choice still applies for this session.
  }
}

export function nightMailActive(current: NightMailState = state): boolean {
  return current.preview !== null || current.preference.enabled;
}

export function syncNightMailRoot(current: NightMailState = state): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!nightMailActive(current)) {
    root.removeAttribute("data-theme-preview");
    root.removeAttribute("data-night-mail-state");
    root.removeAttribute("data-night-mail-mode");
    root.removeAttribute("data-night-mail-signal");
    root.style.removeProperty("--night-mail-inspector");
    return;
  }
  root.setAttribute("data-theme-preview", NIGHT_MAIL_THEME);
  root.setAttribute("data-night-mail-state", current.preview ? "preview" : "applied");
  if (current.preview) root.setAttribute("data-night-mail-mode", current.preview);
  else root.removeAttribute("data-night-mail-mode");
  if (current.preference.signalLine) root.removeAttribute("data-night-mail-signal");
  else root.setAttribute("data-night-mail-signal", "off");
  if (current.preference.inspectorWidth === NIGHT_MAIL_DEFAULTS.inspectorWidth) {
    root.style.removeProperty("--night-mail-inspector");
  } else {
    root.style.setProperty("--night-mail-inspector", `${current.preference.inspectorWidth}px`);
  }
}

/**
 * Call once before the app renders. New installations start on Night Mail;
 * profiles with earlier preferences keep their current theme.
 */
export function bootstrapNightMail(): NightMailPreference {
  const store = storage();
  let preference: NightMailPreference = FALLBACK;
  if (store) {
    try {
      const raw = store.getItem(STORAGE_NIGHT_MAIL);
      const stored = parseNightMailPreference(raw);
      if (stored) {
        preference = stored;
      } else {
        const install = raw === null ? detectNightMailInstall(store) : "existing";
        preference = { ...FALLBACK, install, enabled: install === "new" };
        persist(preference);
      }
    } catch {
      preference = FALLBACK;
    }
  }
  publish({ preference, ready: true, preview: null });
  return preference;
}

export function getNightMailState(): NightMailState {
  return state;
}

export function subscribeNightMail(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateNightMail(
  patch: Partial<Omit<NightMailPreference, "version" | "install">>,
): NightMailPreference {
  const preference: NightMailPreference = {
    ...state.preference,
    ...patch,
    inspectorWidth: clampInspectorWidth(patch.inspectorWidth ?? state.preference.inspectorWidth),
  };
  persist(preference);
  publish({ ...state, preference });
  return preference;
}

export function applyNightMail(): NightMailPreference {
  const preference: NightMailPreference = {
    ...state.preference,
    enabled: true,
    offerDismissed: true,
  };
  persist(preference);
  publish({ ...state, preference, preview: null });
  return preference;
}

export function disableNightMail(): NightMailPreference {
  const preference: NightMailPreference = {
    ...state.preference,
    enabled: false,
    offerDismissed: true,
  };
  persist(preference);
  publish({ ...state, preference, preview: null });
  return preference;
}

export function startNightMailPreview(mode: NightMailMode): void {
  publish({ ...state, preview: mode });
}

export function cancelNightMailPreview(): void {
  if (state.preview === null) return;
  publish({ ...state, preview: null });
}

/** Restores Night Mail defaults. Only the Night Mail key is written. */
export function resetNightMail(): NightMailPreference {
  const preference: NightMailPreference = {
    ...state.preference,
    ...NIGHT_MAIL_DEFAULTS,
    offerDismissed: true,
  };
  persist(preference);
  publish({ ...state, preference, preview: null });
  return preference;
}

/** Clears in-memory state. Intended for tests. */
export function clearNightMailSession(): void {
  publish({ preference: FALLBACK, ready: false, preview: null });
}
