/** Kitty personalization catalogs — themes, chat wallpapers, companion marks. */

export type PaletteId =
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
  | "mono-terminal";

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
  | "noise-bloom";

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
  | "spark-seal";

export type PaletteOption = {
  id: PaletteId;
  label: string;
  /** Preview swatches: accent, surface, ink */
  swatches: [string, string, string];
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
] as const;

export const DEFAULT_PALETTE: PaletteId = "ink-blue";
export const DEFAULT_CHAT_BACKGROUND: ChatBackgroundId = "none";
export const DEFAULT_COMPANION_MARK: CompanionMarkId = "kitty-classic";

export const STORAGE_PALETTE = "agentos:palette";
export const STORAGE_CHAT_BG = "agentos:chat-bg";
export const STORAGE_MARK = "agentos:companion-mark";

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
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) | 0;
  }
  const index = Math.abs(hash) % COMPANION_MARKS.length;
  return COMPANION_MARKS[index]?.id ?? DEFAULT_COMPANION_MARK;
}
