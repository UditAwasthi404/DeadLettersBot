import { useSyncExternalStore } from "react";
import {
  type NightMailMode,
  type NightMailState,
  getNightMailState,
  nightMailActive,
  subscribeNightMail,
} from "../../design/night-mail-preference.ts";

export type NightMailView = NightMailState & { active: boolean };

export function useNightMail(): NightMailView {
  const state = useSyncExternalStore(subscribeNightMail, getNightMailState, getNightMailState);
  return { ...state, active: nightMailActive(state) };
}

export type NightMailChoice = NightMailMode | "system";

export function resolveNightMailChoice(choice: NightMailChoice): NightMailMode {
  if (choice !== "system") return choice;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "dark";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function nightMailModeLabel(mode: NightMailMode): string {
  return mode === "light" ? "Light/Paper" : "Dark/Night Mail";
}
