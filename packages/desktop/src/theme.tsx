import { Theme } from "@radix-ui/themes";
import * as React from "react";
import {
  applyPersonalization,
  DEFAULT_CHAT_BACKGROUND,
  DEFAULT_COMPANION_MARK,
  DEFAULT_PALETTE,
  readStoredChatBackground,
  readStoredCompanionMark,
  readStoredPalette,
  STORAGE_CHAT_BG,
  STORAGE_MARK,
  STORAGE_PALETTE,
  type ChatBackgroundId,
  type CompanionMarkId,
  type PaletteId,
} from "./design/personalization.ts";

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
};

const ThemeModeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeController({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = React.useState<ThemeMode>(() => {
    if (typeof document === "undefined") return "dark";
    const initial = readStoredMode();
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

  React.useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    applyPersonalization({
      palette: readStoredPalette(),
      chatBackground: readStoredChatBackground(),
      markId: readStoredCompanionMark(),
    });
  }, []);

  const setMode = React.useCallback((next: ThemeMode) => {
    setModeState(next);
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const setPalette = React.useCallback((next: PaletteId) => {
    setPaletteState(next);
    try {
      localStorage.setItem(STORAGE_PALETTE, next);
    } catch {
      // ignore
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

  const setCompanionMark = React.useCallback((next: CompanionMarkId) => {
    setCompanionMarkState(next);
    try {
      localStorage.setItem(STORAGE_MARK, next);
    } catch {
      // ignore
    }
  }, []);

  const cycle = React.useCallback(() => {
    setMode(mode === "dark" ? "light" : "dark");
  }, [mode, setMode]);

  React.useEffect(() => {
    applyTheme(mode);
  }, [mode]);

  React.useEffect(() => {
    applyPersonalization({ palette, chatBackground, markId: companionMark });
  }, [palette, chatBackground, companionMark]);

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
    ],
  );

  return (
    <ThemeModeContext.Provider value={value}>
      <Theme appearance={mode} accentColor="blue" grayColor="slate" radius="large">
        {children}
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
