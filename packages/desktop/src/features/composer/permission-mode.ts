import type { LocalPolicy, PermissionLevel } from "../app-runtime.tsx";

export type PermissionMode = "full" | "once" | "each" | "handoff" | "blocked";

export type PermissionModeChoice = {
  id: PermissionMode;
  label: string;
  hint: string;
  level: PermissionLevel;
  local: LocalPolicy;
};

const FULL_CONTROL: PermissionModeChoice = {
  id: "full",
  label: "Full control",
  hint: "Routine work runs without asking.",
  level: 0,
  local: "always_allow",
};

export const PERMISSION_MODES: readonly PermissionModeChoice[] = [
  FULL_CONTROL,
  {
    id: "once",
    label: "Ask once",
    hint: "Ask the first time each tool is used.",
    level: 1,
    local: "always_allow",
  },
  {
    id: "each",
    label: "Ask each time",
    hint: "Confirm every action before it runs.",
    level: 2,
    local: "always_confirm",
  },
  {
    id: "handoff",
    label: "Hand over",
    hint: "Pause and give you control of the screen.",
    level: 3,
    local: "always_confirm",
  },
  {
    id: "blocked",
    label: "Don't use this PC",
    hint: "The bot cannot run anything on this computer.",
    level: 0,
    local: "never",
  },
];

export function permissionModeFrom(
  level: number | undefined,
  local: LocalPolicy | undefined,
): PermissionMode {
  if (local === "never") return "blocked";
  if ((level ?? 0) >= 3) return "handoff";
  if ((level ?? 0) >= 2 || local === "always_confirm") return "each";
  if (level === 1) return "once";
  return "full";
}

export function permissionModeChoice(mode: PermissionMode): PermissionModeChoice {
  return PERMISSION_MODES.find((choice) => choice.id === mode) ?? FULL_CONTROL;
}
