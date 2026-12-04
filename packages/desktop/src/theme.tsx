import { Theme } from "@radix-ui/themes";
import * as React from "react";

export type ThemeMode = "dark";
export type ResolvedTheme = "dark";

function applyDark() {
  document.documentElement.dataset.theme = "dark";
  document.documentElement.style.colorScheme = "dark";
  window.agentOS?.setNativeTheme?.("dark");
}

applyDark();

type ThemeContextValue = {
  mode: ThemeMode;
  resolved: ResolvedTheme;
  setMode: (mode: ThemeMode) => void;
  cycle: () => void;
};

const ThemeModeContext = React.createContext<ThemeContextValue | null>(null);

export function ThemeController({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    applyDark();
  }, []);

  const value = React.useMemo<ThemeContextValue>(
    () => ({
      mode: "dark",
      resolved: "dark",
      setMode: () => applyDark(),
      cycle: () => applyDark(),
    }),
    [],
  );

  return (
    <ThemeModeContext.Provider value={value}>
      <Theme appearance="dark" accentColor="green" grayColor="mauve" radius="full">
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
