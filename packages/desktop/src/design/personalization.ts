/** Kitty personalization catalogs — themes, chat wallpapers, companion marks. */

export type PaletteId =
  | "monochrome"
  | "ink-blue"
  | "graphite"
  | "ocean"
  | "matcha"
  | "ember"
  | "orchid"
  | "citrus"
  | "arctic"
  | "sandstone"
  | "neon-arcade"
  | "forest"
  | "mono-terminal"
  | "ultron";

export type ChatBackgroundId =
  | "none"
  | "soft-dots"
  | "fine-grid"
  | "diagonal-hatch"
  | "paper-grain"
  | "constellation"
  | "soft-waves"
  | "circuit"
  | "rain-streaks"
  | "leaf-silhouette"
  | "horizon-bands"
  | "noise-bloom"
  | "ultron-core"
  | "paper-lines"
  | "airmail-edge"
  | "red-circuit"
  | "scanlines";

export type CompanionMarkId =
  | "kitty-classic"
  | "kitty-wink"
  | "kitty-blush"
  | "kitty-smile"
  | "fox"
  | "owl"
  | "bunny"
  | "bear"
  | "panda"
  | "bird"
  | "cloud"
  | "spark-seal"
  | "ultron-cat"
  | "letter-classic"
  | "letter-wink"
  | "letter-sealed"
  | "letter-smile"
  | "letter-airmail"
  | "letter-signal"
  | "sentinel-classic"
  | "sentinel-glare"
  | "sentinel-scan"
  | "sentinel-sigil"
  | "sentinel-cracked"
  | "sentinel-cat";

export type PaletteOption = {
  id: PaletteId;
  label: string;
  /** Preview swatches: accent, surface, ink */
  swatches: [string, string, string];
  /** Special-edition themes (e.g. Ultron) — pickers may badge these. */
  special?: true;
};

export type ChatBackgroundOption = {
  id: ChatBackgroundId;
  label: string;
};

export type CompanionMarkOption = {
  id: CompanionMarkId;
  label: string;
};

export const PALETTES: readonly PaletteOption[] = [
  { id: "monochrome", label: "Monochrome", swatches: ["#f2f2f2", "#111111", "#f5f5f5"] },
  { id: "ink-blue", label: "Ink Blue", swatches: ["#a8c7fa", "#181c24", "#e8eaed"] },
  { id: "graphite", label: "Graphite", swatches: ["#c4c7c5", "#1a1c1e", "#e3e3e3"] },
  { id: "ocean", label: "Ocean", swatches: ["#5eb1ef", "#0f1c28", "#d7ecff"] },
  { id: "matcha", label: "Matcha", swatches: ["#8bc99a", "#141c16", "#e4f0e6"] },
  { id: "ember", label: "Ember", swatches: ["#f0a06a", "#1c1410", "#f3e6dc"] },
  { id: "orchid", label: "Orchid", swatches: ["#d4a5c0", "#1a1418", "#f0e4ec"] },
  { id: "citrus", label: "Citrus", swatches: ["#e8c547", "#18160e", "#f4efd6"] },
  { id: "arctic", label: "Arctic", swatches: ["#9ad4e8", "#101820", "#e4f2f7"] },
  { id: "sandstone", label: "Sandstone", swatches: ["#c9a882", "#1a1612", "#efe6d8"] },
  { id: "neon-arcade", label: "Neon Arcade", swatches: ["#3de7c7", "#120f1a", "#e8fff9"] },
  { id: "forest", label: "Forest", swatches: ["#6db88a", "#101612", "#e2efe6"] },
  { id: "mono-terminal", label: "Mono Terminal", swatches: ["#7ddea0", "#0c0f0c", "#d8ecd8"] },
  {
    id: "ultron",
    label: "Ultron (Special Edition)",
    swatches: ["#FF1F3D", "#0A0A0C", "#E6E8EC"],
    special: true,
  },
] as const;

export const CHAT_BACKGROUNDS: readonly ChatBackgroundOption[] = [
  { id: "none", label: "None" },
  { id: "soft-dots", label: "Soft dots" },
  { id: "fine-grid", label: "Fine grid" },
  { id: "diagonal-hatch", label: "Diagonal hatch" },
  { id: "paper-grain", label: "Paper grain" },
  { id: "constellation", label: "Constellation" },
  { id: "soft-waves", label: "Soft waves" },
  { id: "circuit", label: "Circuit" },
  { id: "rain-streaks", label: "Rain streaks" },
  { id: "leaf-silhouette", label: "Leaf silhouette" },
  { id: "horizon-bands", label: "Horizon bands" },
  { id: "noise-bloom", label: "Noise bloom" },
  { id: "ultron-core", label: "Ultron Core" },
  { id: "paper-lines", label: "Paper lines" },
  { id: "airmail-edge", label: "Airmail edge" },
  { id: "red-circuit", label: "Red circuit" },
  { id: "scanlines", label: "Scanlines" },
] as const;

export const COMPANION_MARKS: readonly CompanionMarkOption[] = [
  { id: "kitty-classic", label: "Kitty Classic" },
  { id: "kitty-wink", label: "Kitty Wink" },
  { id: "kitty-blush", label: "Kitty Blush" },
  { id: "kitty-smile", label: "Kitty Soft smile" },
  { id: "fox", label: "Fox" },
  { id: "owl", label: "Owl" },
  { id: "bunny", label: "Bunny" },
  { id: "bear", label: "Bear" },
  { id: "panda", label: "Panda" },
  { id: "bird", label: "Bird" },
  { id: "cloud", label: "Cloud" },
  { id: "spark-seal", label: "Spark seal" },
  { id: "ultron-cat", label: "Ultron Cat" },
  { id: "letter-classic", label: "Letter" },
  { id: "letter-wink", label: "Letter wink" },
  { id: "letter-sealed", label: "Letter sealed" },
  { id: "letter-smile", label: "Letter smile" },
  { id: "letter-airmail", label: "Airmail" },
  { id: "letter-signal", label: "Signal" },
  { id: "sentinel-classic", label: "Sentinel" },
  { id: "sentinel-glare", label: "Sentinel glare" },
  { id: "sentinel-scan", label: "Sentinel scan" },
  { id: "sentinel-sigil", label: "Sentinel sigil" },
  { id: "sentinel-cracked", label: "Sentinel cracked" },
  { id: "sentinel-cat", label: "Sentinel cat" },
] as const;

export const DEFAULT_PALETTE: PaletteId = "monochrome";
export const DEFAULT_CHAT_BACKGROUND: ChatBackgroundId = "none";
export const DEFAULT_COMPANION_MARK: CompanionMarkId = "kitty-classic";

export const STORAGE_PALETTE = "agentos:palette";
/** Marks that the one-time switch to the monochrome default has run. */
export const STORAGE_MONOCHROME_MIGRATED = "agentos:palette-monochrome-migrated";
export const STORAGE_CHAT_BG = "agentos:chat-bg";
export const STORAGE_MARK = "agentos:companion-mark";
export const STORAGE_THEME = "agentos:theme";
export const STORAGE_SPECIAL_SNAPSHOT = "agentos:special-edition-snapshot";

export type ThemeModePreference = "light" | "dark";

export type PersonalizationSnapshot = {
  palette: PaletteId;
  chatBackground: ChatBackgroundId;
  markId: CompanionMarkId;
  mode: ThemeModePreference;
};

export const ULTRON_SPECIAL_PRESET: PersonalizationSnapshot = {
  palette: "ultron",
  chatBackground: "ultron-core",
  markId: "ultron-cat",
  mode: "dark",
};

export function isUltronSpecialEdition(palette: PaletteId): boolean {
  return palette === "ultron";
}

/** One-click Ultron preset; returns the next picks and the snapshot to restore later. */
export function applySpecialEdition(
  edition: "ultron",
  current: PersonalizationSnapshot,
): { next: PersonalizationSnapshot; snapshot: PersonalizationSnapshot } {
  if (edition !== "ultron") {
    return { next: current, snapshot: current };
  }
  return { next: { ...ULTRON_SPECIAL_PRESET }, snapshot: { ...current } };
}

export function parsePersonalizationSnapshot(
  value: unknown,
): PersonalizationSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.palette !== "string" || !isPaletteId(row.palette)) return null;
  if (typeof row.chatBackground !== "string" || !isChatBackgroundId(row.chatBackground))
    return null;
  if (typeof row.markId !== "string" || !isCompanionMarkId(row.markId)) return null;
  if (row.mode !== "light" && row.mode !== "dark") return null;
  return {
    palette: row.palette,
    chatBackground: row.chatBackground,
    markId: row.markId,
    mode: row.mode,
  };
}

export function exitSpecialEdition(
  snapshot: PersonalizationSnapshot | null | undefined,
): PersonalizationSnapshot {
  return (
    parsePersonalizationSnapshot(snapshot) ?? {
      palette: DEFAULT_PALETTE,
      chatBackground: DEFAULT_CHAT_BACKGROUND,
      markId: DEFAULT_COMPANION_MARK,
      mode: "dark",
    }
  );
}

export function readSpecialEditionSnapshot(): PersonalizationSnapshot | null {
  try {
    const raw = localStorage.getItem(STORAGE_SPECIAL_SNAPSHOT);
    if (!raw) return null;
    return parsePersonalizationSnapshot(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeSpecialEditionSnapshot(snapshot: PersonalizationSnapshot | null): void {
  try {
    if (!snapshot) {
      localStorage.removeItem(STORAGE_SPECIAL_SNAPSHOT);
      return;
    }
    localStorage.setItem(STORAGE_SPECIAL_SNAPSHOT, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
}

export function isPaletteId(value: string): value is PaletteId {
  return PALETTES.some((entry) => entry.id === value);
}

export function isChatBackgroundId(value: string): value is ChatBackgroundId {
  return CHAT_BACKGROUNDS.some((entry) => entry.id === value);
}

export function isCompanionMarkId(value: string): value is CompanionMarkId {
  return COMPANION_MARKS.some((entry) => entry.id === value);
}

export function readStoredPalette(): PaletteId {
  try {
    if (!localStorage.getItem(STORAGE_MONOCHROME_MIGRATED)) {
      localStorage.setItem(STORAGE_MONOCHROME_MIGRATED, "1");
      const previous = localStorage.getItem(STORAGE_PALETTE);
      if (previous === "ultron" && !localStorage.getItem("agentos:brand-theme")) {
        localStorage.setItem("agentos:brand-theme", "ultron");
      }
      if (previous) localStorage.setItem(STORAGE_PALETTE, DEFAULT_PALETTE);
      const snapshot = readSpecialEditionSnapshot();
      if (snapshot) writeSpecialEditionSnapshot({ ...snapshot, palette: DEFAULT_PALETTE });
    }
    const raw = localStorage.getItem(STORAGE_PALETTE);
    if (raw && isPaletteId(raw)) return raw;
  } catch {
    // ignore
  }
  return DEFAULT_PALETTE;
}

export function readStoredChatBackground(): ChatBackgroundId {
  try {
    const raw = localStorage.getItem(STORAGE_CHAT_BG);
    if (raw && isChatBackgroundId(raw)) return raw;
  } catch {
    // ignore
  }
  return DEFAULT_CHAT_BACKGROUND;
}

export function readStoredCompanionMark(): CompanionMarkId {
  try {
    const raw = localStorage.getItem(STORAGE_MARK);
    if (raw && isCompanionMarkId(raw)) return raw;
  } catch {
    // ignore
  }
  return DEFAULT_COMPANION_MARK;
}

export function applyPersonalization(input: {
  palette: PaletteId;
  chatBackground: ChatBackgroundId;
  markId: CompanionMarkId;
}): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.palette = input.palette;
  root.dataset.chatBg = input.chatBackground;
  root.dataset.mark = input.markId;
}

/** Seeded mark when the user has not pinned a preferred companion icon. */
export function seededCompanionMark(seed: string): CompanionMarkId {
  // Keep seeding stable: ignore special-edition marks so adding Ultron does not
  // reshuffle existing agent avatars.
  const pool = COMPANION_MARKS.filter(
    (entry) =>
      !entry.id.startsWith("letter-") &&
      !entry.id.startsWith("sentinel-") &&
      entry.id !== "ultron-cat",
  );
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  const index = Math.abs(hash) % pool.length;
  return pool[index]?.id ?? DEFAULT_COMPANION_MARK;
}
