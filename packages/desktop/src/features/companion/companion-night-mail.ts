import { useEffect, useState } from "react";
import {
  type NightMailMode,
  STORAGE_NIGHT_MAIL,
  readStoredNightMail,
} from "../../design/night-mail-preference.ts";

const THEME_KEY = "agentos:theme";

/** Reads the mirrored appearance. The companion never chooses a default of its own. */
export function readCompanionNightMail(): NightMailMode | null {
  if (!readStoredNightMail()?.enabled) return null;
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function useCompanionNightMail(): NightMailMode | null {
  const [mode, setMode] = useState<NightMailMode | null>(readCompanionNightMail);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key && event.key !== STORAGE_NIGHT_MAIL && event.key !== THEME_KEY) return;
      setMode(readCompanionNightMail());
    };
    setMode(readCompanionNightMail());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return mode;
}
