import { Theme } from "@radix-ui/themes";
import * as React from "react";

/** Appearance skin: current Duolingo-juicy look vs Contour topographic skin. */
export type UiTheme = "minimal" | "contour";
/** Light/dark preference — applies fully under Minimal; Contour stays dark-warm. */
export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const MODE_KEY = "agentos:theme-duo";
const UI_THEME_KEY = "agentos:ui-theme";
const QUERY = "(prefers-color-scheme: dark)";

function readStoredMode(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(MODE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {
    // Storage can be blocked; fall through to the default.
  }
  return "light";
}

function readStoredUiTheme(): UiTheme {
  try {
    const stored = window.localStorage.getItem(UI_THEME_KEY);
    if (stored === "minimal" || stored === "contour") return stored;
    // Migrate older key if present.
    const legacy = window.localStorage.getItem("agentos:theme");
    if (legacy === "contour") return "contour";
  } catch {
    // ignore
  }
  return "minimal";
}

function prefersDark(): boolean {
  try {
    return window.matchMedia?.(QUERY)?.matches === true;
  } catch {
    return false;
  }
}

function resolve(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (mode === "system") return systemDark ? "dark" : "light";
  return mode;
}

function applyDocumentTheme(uiTheme: UiTheme, resolved: ResolvedTheme) {
  const root = document.documentElement;
  root.dataset.uiTheme = uiTheme;
  // Contour is a dark-warm skin; keep colorScheme dark so native chrome matches.
  const paint: ResolvedTheme = uiTheme === "contour" ? "dark" : resolved;
  root.dataset.theme = paint;
  root.style.colorScheme = paint;
  // Native window fill uses Contour charcoal when that skin is active.
  window.agentOS?.setNativeTheme?.(uiTheme === "contour" ? "contour" : paint);
}

// Resolve and paint as soon as this module loads so the app never flashes.
const initialMode = readStoredMode();
const initialUiTheme = readStoredUiTheme();
const initialResolved = resolve(initialMode, prefersDark());
applyDocumentTheme(initialUiTheme, initialResolved);

type ThemeContextValue = {
  uiTheme: UiTheme;
  setUiTheme: (theme: UiTheme) => void;
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycle: () => void;
};

const ThemeModeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeController({ children }: { children: React.ReactNode }) {
  const [uiTheme, setUiThemeState] = React.useState<UiTheme>(initialUiTheme);
  const [mode, setModeState] = React.useState<ThemeMode>(initialMode);
  const [systemDark, setSystemDark] = React.useState<boolean>(prefersDark);
  const resolved = resolve(mode, systemDark);

  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(QUERY);
    if (!media?.addEventListener) return;
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  React.useEffect(() => {
    applyDocumentTheme(uiTheme, resolved);
  }, [uiTheme, resolved]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      // Persisting the preference is best-effort.
    }
  }, [mode]);

  React.useEffect(() => {
    try {
      window.localStorage.setItem(UI_THEME_KEY, uiTheme);
    } catch {
      // Best-effort.
    }
  }, [uiTheme]);

  const value = React.useMemo<ThemeContextValue>(
    () => ({
      uiTheme,
      setUiTheme: setUiThemeState,
      mode,
      resolved,
      setMode: setModeState,
      cycle: () =>
        setUiThemeState((current) => (current === "minimal" ? "contour" : "minimal")),
    }),
    [uiTheme, mode, resolved],
  );

  const radixAppearance = uiTheme === "contour" ? "dark" : resolved;

  return (
    <ThemeModeContext.Provider value={value}>
      <Theme
        appearance={radixAppearance}
        accentColor={uiTheme === "contour" ? "lime" : "grass"}
        grayColor={uiTheme === "contour" ? "sand" : "slate"}
        radius={uiTheme === "contour" ? "full" : "large"}
      >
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
