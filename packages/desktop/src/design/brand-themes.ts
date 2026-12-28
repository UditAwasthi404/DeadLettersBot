/** Product themes. Kitty and Ultron are theme names only; glass is macOS Liquid Glass chrome. */

export type BrandThemeId = "deadletter" | "kitty" | "ultron" | "glass";

export type BrandTheme = {
  id: BrandThemeId;
  label: string;
  badge: string;
  special: boolean;
  darkOnly: boolean;
  radixAccent: "indigo" | "blue" | "red";
  defaultBackground: string;
  marks: readonly string[];
  status: { search: string; read: string; click: string; write: string };
};

export const BRAND_THEMES: readonly BrandTheme[] = [
  {
    id: "deadletter",
    label: "DeadLetterBot",
    badge: "Default",
    special: false,
    darkOnly: false,
    radixAccent: "indigo",
    defaultBackground: "paper-lines",
    marks: [
      "letter-classic",
      "letter-wink",
      "letter-sealed",
      "letter-smile",
      "letter-airmail",
      "letter-signal",
    ],
    status: { search: "searching", read: "reading", click: "clicking", write: "writing" },
  },
  {
    id: "kitty",
    label: "Kitty",
    badge: "Special Edition",
    special: true,
    darkOnly: false,
    radixAccent: "blue",
    defaultBackground: "none",
    marks: [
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
    ],
    status: { search: "Searching…", read: "Reading…", click: "Clicking…", write: "Typing…" },
  },
  {
    id: "ultron",
    label: "Ultron",
    badge: "Special Edition",
    special: true,
    darkOnly: true,
    radixAccent: "red",
    defaultBackground: "ultron-core",
    marks: [
      "sentinel-classic",
      "sentinel-glare",
      "sentinel-scan",
      "sentinel-sigil",
      "sentinel-cracked",
      "sentinel-cat",
    ],
    status: { search: "scanning", read: "analyzing", click: "executing", write: "overriding" },
  },
  {
    id: "glass",
    label: "Liquid Glass",
    badge: "macOS",
    special: false,
    darkOnly: false,
    radixAccent: "blue",
    defaultBackground: "soft-waves",
    marks: [
      "letter-classic",
      "letter-wink",
      "letter-sealed",
      "letter-smile",
      "letter-airmail",
      "letter-signal",
    ],
    status: { search: "searching", read: "reading", click: "clicking", write: "writing" },
  },
] as const;

export const DEFAULT_BRAND_THEME: BrandThemeId = "deadletter";
export const STORAGE_BRAND_THEME = "agentos:brand-theme";

export function isBrandThemeId(value: string): value is BrandThemeId {
  return BRAND_THEMES.some((theme) => theme.id === value);
}

export function brandThemeById(id: BrandThemeId): BrandTheme {
  return BRAND_THEMES.find((theme) => theme.id === id) ?? BRAND_THEMES[0]!;
}

/** ultron-kitty and a bare ultron palette migrate to the Ultron theme. Missing → deadletter. */
export function migrateBrandTheme(raw: string | null | undefined): BrandThemeId {
  if (!raw) return DEFAULT_BRAND_THEME;
  if (raw === "ultron-kitty" || raw === "ultron") return "ultron";
  if (isBrandThemeId(raw)) return raw;
  return DEFAULT_BRAND_THEME;
}

export function readStoredBrandTheme(): BrandThemeId {
  try {
    const stored = localStorage.getItem(STORAGE_BRAND_THEME);
    if (stored) return migrateBrandTheme(stored);
    const palette = localStorage.getItem("agentos:palette");
    if (palette === "ultron" || palette === "ultron-kitty") return "ultron";
  } catch {
    // ignore
  }
  return DEFAULT_BRAND_THEME;
}

export function applyBrandTheme(id: BrandThemeId): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.brandTheme = id;
}

/**
 * The bundled look applied when a brand theme is picked.
 * Kitty uses the default monochrome palette, no wallpaper and kitty-classic.
 * A later change to palette, wallpaper, or companion mark is stored on its own
 * and is not overwritten until a brand theme is picked again.
 */
export type BrandThemeLook = {
  palette: "monochrome" | "ultron";
  chatBackground: "none" | "paper-lines" | "ultron-core";
  markId: "kitty-classic" | "letter-classic" | "sentinel-classic";
  /** Ultron is dark-only. Other themes keep the current light/dark choice. */
  mode?: "dark";
};

export function brandThemeLook(id: BrandThemeId): BrandThemeLook {
  if (id === "kitty") {
    return { palette: "monochrome", chatBackground: "none", markId: "kitty-classic" };
  }
  if (id === "ultron") {
    return {
      palette: "ultron",
      chatBackground: "ultron-core",
      markId: "sentinel-classic",
      mode: "dark",
    };
  }
  return { palette: "monochrome", chatBackground: "paper-lines", markId: "letter-classic" };
}
