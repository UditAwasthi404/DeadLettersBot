export const STORAGE_SIZE_SETTINGS = "agentos:size-settings";

/** Matches `--font-scale` in tokens.css. Default multiplier is 1. */
export const BASE_FONT_SCALE = 1;

export type SizeSettings = {
  uiScale: number;
  textScale: number;
  lineScale: number;
  iconScale: number;
  avatarScale: number;
  spaceScale: number;
  radiusScale: number;
  chatWidth: number;
};

export type SizeKey = keyof SizeSettings;

export const SIZE_RANGES: Record<SizeKey, { min: number; max: number; step: number }> = {
  uiScale: { min: 0.75, max: 1.5, step: 0.05 },
  textScale: { min: 0.75, max: 1.4, step: 0.05 },
  lineScale: { min: 0.85, max: 1.3, step: 0.05 },
  iconScale: { min: 0.75, max: 1.4, step: 0.05 },
  avatarScale: { min: 0.75, max: 1.4, step: 0.05 },
  spaceScale: { min: 0.6, max: 1.5, step: 0.05 },
  radiusScale: { min: 0, max: 1.6, step: 0.1 },
  chatWidth: { min: 560, max: 1280, step: 16 },
};

export const DEFAULT_SIZE_SETTINGS: SizeSettings = {
  uiScale: 1,
  textScale: 1,
  lineScale: 1,
  iconScale: 1,
  avatarScale: 1,
  spaceScale: 1,
  radiusScale: 1,
  chatWidth: 768,
};

export const SIZE_PRESETS: Array<{ id: string; label: string; values: Partial<SizeSettings> }> = [
  {
    id: "compact",
    label: "Compact",
    values: { uiScale: 0.9, textScale: 0.95, lineScale: 0.95, iconScale: 0.95, avatarScale: 0.9, spaceScale: 0.8 },
  },
  {
    id: "default",
    label: "Default",
    values: { uiScale: 1, textScale: 1, lineScale: 1, iconScale: 1, avatarScale: 1, spaceScale: 1 },
  },
  {
    id: "comfortable",
    label: "Comfortable",
    values: { uiScale: 1.1, textScale: 1, lineScale: 1.05, iconScale: 1.05, avatarScale: 1.05, spaceScale: 1.15 },
  },
  {
    id: "large",
    label: "Extra large",
    values: { uiScale: 1.25, textScale: 1.1, lineScale: 1.1, iconScale: 1.15, avatarScale: 1.15, spaceScale: 1.2 },
  },
];

const KEYS = Object.keys(DEFAULT_SIZE_SETTINGS) as SizeKey[];

export function clampSize(key: SizeKey, value: unknown): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return DEFAULT_SIZE_SETTINGS[key];
  const { min, max } = SIZE_RANGES[key];
  return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
}

export function parseSizeSettings(raw: unknown): SizeSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const next = { ...DEFAULT_SIZE_SETTINGS };
  for (const key of KEYS) next[key] = clampSize(key, source[key]);
  return next;
}

export function readSizeSettings(): SizeSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SIZE_SETTINGS);
    return raw ? parseSizeSettings(JSON.parse(raw)) : { ...DEFAULT_SIZE_SETTINGS };
  } catch {
    return { ...DEFAULT_SIZE_SETTINGS };
  }
}

export function writeSizeSettings(settings: SizeSettings): void {
  try {
    localStorage.setItem(STORAGE_SIZE_SETTINGS, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable; the change still applies for this session.
  }
}

export function matchingPreset(settings: SizeSettings): string | null {
  const preset = SIZE_PRESETS.find((item) =>
    (Object.entries(item.values) as Array<[SizeKey, number]>).every(([key, value]) => settings[key] === value),
  );
  return preset?.id ?? null;
}

function setVar(name: string, value: string | null): void {
  const style = document.documentElement.style;
  if (value === null) style.removeProperty(name);
  else style.setProperty(name, value);
}

function setFlag(name: string, on: boolean): void {
  const root = document.documentElement;
  if (on) root.setAttribute(name, "on");
  else root.removeAttribute(name);
}

export function applySizeSettings(settings: SizeSettings): void {
  const custom = (key: SizeKey) => settings[key] !== DEFAULT_SIZE_SETTINGS[key];
  const scaleVar = (key: SizeKey, name: string) => setVar(name, custom(key) ? String(settings[key]) : null);

  setVar("--font-scale", custom("textScale") ? String(+(BASE_FONT_SCALE * settings.textScale).toFixed(4)) : null);
  scaleVar("lineScale", "--line-scale");
  scaleVar("iconScale", "--icon-scale");
  scaleVar("avatarScale", "--avatar-scale");
  scaleVar("spaceScale", "--space-scale");
  scaleVar("radiusScale", "--radius-scale");
  const chat = custom("chatWidth") ? `${settings.chatWidth}px` : null;
  setVar("--composer-max", chat);
  setVar("--size-chat-max", chat);

  setFlag("data-icon-scale", custom("iconScale"));
  setFlag("data-avatar-scale", custom("avatarScale"));
  setFlag("data-space-scale", custom("spaceScale"));
  setFlag("data-radius-scale", custom("radiusScale"));

  const root = document.documentElement;
  setVar("--ui-scale", custom("uiScale") ? String(settings.uiScale) : null);
  setFlag("data-ui-scale", custom("uiScale"));
  const bridge = window.agentOS?.window;
  if (bridge?.setZoom) {
    root.style.removeProperty("zoom");
    void bridge.setZoom(settings.uiScale).catch(() => undefined);
  } else if (custom("uiScale")) {
    root.style.setProperty("zoom", String(settings.uiScale));
  } else {
    root.style.removeProperty("zoom");
  }
}
