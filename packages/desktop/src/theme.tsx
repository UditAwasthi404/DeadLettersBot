import { Theme } from "@radix-ui/themes";
import * as React from "react";
import {
  applyPersonalization,
  applySpecialEdition,
  DEFAULT_CHAT_BACKGROUND,
  DEFAULT_COMPANION_MARK,
  DEFAULT_PALETTE,
  exitSpecialEdition,
  isUltronSpecialEdition,
  readSpecialEditionSnapshot,
  readStoredChatBackground,
  readStoredCompanionMark,
  readStoredPalette,
  STORAGE_CHAT_BG,
  STORAGE_MARK,
  STORAGE_PALETTE,
  writeSpecialEditionSnapshot,
  type ChatBackgroundId,
  type CompanionMarkId,
  type PaletteId,
  type PersonalizationSnapshot,
} from "./design/personalization.ts";
import {
  applyBrandTheme,
  brandThemeById,
  brandThemeLook,
  readStoredBrandTheme,
  STORAGE_BRAND_THEME,
  type BrandThemeId,
} from "./design/brand-themes.ts";

export type ThemeMode = "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "agentos:theme";

function readStoredMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark") return raw;
  } catch {
    // ignore
  }
  return "dark";
}

function applyTheme(mode: ThemeMode) {
  document.documentElement.dataset.theme = mode;
  document.documentElement.style.colorScheme = mode;
  window.agentOS?.setNativeTheme?.(mode);
}

type ThemeContextValue = {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycle: () => void;
  palette: PaletteId;
  setPalette: (palette: PaletteId) => void;
  chatBackground: ChatBackgroundId;
  setChatBackground: (id: ChatBackgroundId) => void;
  companionMark: CompanionMarkId;
  setCompanionMark: (id: CompanionMarkId) => void;
  brandTheme: BrandThemeId;
  setBrandTheme: (id: BrandThemeId) => void;
  specialEditionActive: boolean;
  activateSpecialEdition: (edition?: "ultron") => void;
  exitSpecialEditionTheme: () => void;
  playSpecialTransition: boolean;
};

const ThemeModeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeController({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = React.useState<ThemeMode>(() => {
    if (typeof document === "undefined") return "dark";
    const initialPalette = readStoredPalette();
    const initial = isUltronSpecialEdition(initialPalette) ? "dark" : readStoredMode();
    applyTheme(initial);
    return initial;
  });

  const [palette, setPaletteState] = React.useState<PaletteId>(() => {
    if (typeof document === "undefined") return DEFAULT_PALETTE;
    return readStoredPalette();
  });

  const [chatBackground, setChatBackgroundState] = React.useState<ChatBackgroundId>(() => {
    if (typeof document === "undefined") return DEFAULT_CHAT_BACKGROUND;
    return readStoredChatBackground();
  });

  const [companionMark, setCompanionMarkState] = React.useState<CompanionMarkId>(() => {
    if (typeof document === "undefined") return DEFAULT_COMPANION_MARK;
    return readStoredCompanionMark();
  });

  const [brandTheme, setBrandThemeState] = React.useState<BrandThemeId>(() => {
    if (typeof document === "undefined") return "deadletter";
    const initial = readStoredBrandTheme();
    applyBrandTheme(initial);
    return initial;
  });

  const [playSpecialTransition, setPlaySpecialTransition] = React.useState(false);

  React.useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    applyPersonalization({
      palette: readStoredPalette(),
      chatBackground: readStoredChatBackground(),
      markId: readStoredCompanionMark(),
    });
  }, []);

  const persistSnapshot = React.useCallback((next: PersonalizationSnapshot) => {
    setPaletteState(next.palette);
    setChatBackgroundState(next.chatBackground);
    setCompanionMarkState(next.markId);
    setModeState(next.mode);
    applyTheme(next.mode);
    try {
      localStorage.setItem(STORAGE_PALETTE, next.palette);
      localStorage.setItem(STORAGE_CHAT_BG, next.chatBackground);
      localStorage.setItem(STORAGE_MARK, next.markId);
      localStorage.setItem(STORAGE_KEY, next.mode);
    } catch {
      // ignore
    }
  }, []);

  const setMode = React.useCallback(
    (next: ThemeMode) => {
      if (isUltronSpecialEdition(palette) && next === "light") return;
      setModeState(next);
      applyTheme(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
    },
    [palette],
  );

  const setPalette = React.useCallback((next: PaletteId) => {
    setPaletteState(next);
    try {
      localStorage.setItem(STORAGE_PALETTE, next);
    } catch {
      // ignore
    }
    if (isUltronSpecialEdition(next)) {
      setModeState("dark");
      applyTheme("dark");
      try {
        localStorage.setItem(STORAGE_KEY, "dark");
      } catch {
        // ignore
      }
    }
  }, []);

  const setChatBackground = React.useCallback((next: ChatBackgroundId) => {
    setChatBackgroundState(next);
    try {
      localStorage.setItem(STORAGE_CHAT_BG, next);
    } catch {
      // ignore
    }
  }, []);

  const setBrandTheme = React.useCallback((next: BrandThemeId) => {
    const look = brandThemeLook(next);
    setBrandThemeState(next);
    applyBrandTheme(next);
    setPaletteState(look.palette);
    setChatBackgroundState(look.chatBackground);
    setCompanionMarkState(look.markId);
    if (look.mode) {
      setModeState(look.mode);
      applyTheme(look.mode);
    }
    try {
      localStorage.setItem(STORAGE_BRAND_THEME, next);
      localStorage.setItem(STORAGE_PALETTE, look.palette);
      localStorage.setItem(STORAGE_CHAT_BG, look.chatBackground);
      localStorage.setItem(STORAGE_MARK, look.markId);
      if (look.mode) localStorage.setItem(STORAGE_KEY, look.mode);
    } catch {
      // ignore
    }
    void window.agentOS?.pet?.updateSettings?.({ brandTheme: next });
  }, []);

  const setCompanionMark = React.useCallback((next: CompanionMarkId) => {
    setCompanionMarkState(next);
    try {
      localStorage.setItem(STORAGE_MARK, next);
    } catch {
      // ignore
    }
  }, []);

  const activateSpecialEdition = React.useCallback(
    (edition: "ultron" = "ultron") => {
      const current: PersonalizationSnapshot = {
        palette,
        chatBackground,
        markId: companionMark,
        mode,
      };
      const { next, snapshot } = applySpecialEdition(edition, current);
      writeSpecialEditionSnapshot(snapshot);
      setPlaySpecialTransition(true);
      window.setTimeout(() => setPlaySpecialTransition(false), 600);
      persistSnapshot(next);
    },
    [palette, chatBackground, companionMark, mode, persistSnapshot],
  );

  const exitSpecialEditionTheme = React.useCallback(() => {
    const restored = exitSpecialEdition(readSpecialEditionSnapshot());
    writeSpecialEditionSnapshot(null);
    persistSnapshot(restored);
  }, [persistSnapshot]);

  const cycle = React.useCallback(() => {
    if (isUltronSpecialEdition(palette)) return;
    setMode(mode === "dark" ? "light" : "dark");
  }, [mode, setMode, palette]);

  React.useEffect(() => {
    applyTheme(mode);
  }, [mode]);

  React.useEffect(() => {
    applyPersonalization({ palette, chatBackground, markId: companionMark });
    applyBrandTheme(brandTheme);
  }, [palette, chatBackground, companionMark, brandTheme]);

  const specialEditionActive = brandTheme === "ultron" || isUltronSpecialEdition(palette);
  const accentColor = brandThemeById(brandTheme).radixAccent;

  const value = React.useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolved: mode,
      setMode,
      cycle,
      palette,
      setPalette,
      chatBackground,
      setChatBackground,
      companionMark,
      setCompanionMark,
      brandTheme,
      setBrandTheme,
      specialEditionActive,
      activateSpecialEdition,
      exitSpecialEditionTheme,
      playSpecialTransition,
    }),
    [
      mode,
      setMode,
      cycle,
      palette,
      setPalette,
      chatBackground,
      setChatBackground,
      companionMark,
      setCompanionMark,
      brandTheme,
      setBrandTheme,
      specialEditionActive,
      activateSpecialEdition,
      exitSpecialEditionTheme,
      playSpecialTransition,
    ],
  );

  return (
    <ThemeModeContext.Provider value={value}>
      <Theme appearance={mode} accentColor={accentColor} grayColor="slate" radius="medium">
        {children}
        {playSpecialTransition ? <div className="ultron-scan-wipe" aria-hidden="true" /> : null}
      </Theme>
    </ThemeModeContext.Provider>
  );
}

export function useThemeMode(): ThemeContextValue {
  const value = React.useContext(ThemeModeContext);
  if (!value) throw new Error("useThemeMode must be used inside ThemeController");
  return value;
}

/** Same as useThemeMode, but returns null outside ThemeController (tests / isolated previews). */
export function useOptionalThemeMode(): ThemeContextValue | null {
  return React.useContext(ThemeModeContext);
}
