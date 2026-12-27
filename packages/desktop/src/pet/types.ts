export type PetSize = "S" | "M" | "L";

export type PetMood =
  | "idle"
  | "hover"
  | "listening"
  | "thinking"
  | "working"
  | "success"
  | "attention"
  | "error"
  | "sleeping";

export interface PetSettings {
  enabled: boolean;
  size: PetSize;
  /** Active product theme. The pet window reads this on load and on every update. */
  brandTheme: "deadletter" | "kitty" | "ultron" | "glass";
  shortcut: string;
  pointAndChatShortcut: string;
  sound: boolean;
  doNotDisturb: boolean;
  dndScheduleEnabled: boolean;
  dndStart: string;
  dndEnd: string;
  launchOnLogin: boolean;
  notifySteps: boolean;
  notifyDone: boolean;
  notifyFailed: boolean;
  notifyApprovals: boolean;
  notifyInput: boolean;
  recentPrompts: string[];
}

export const DEFAULT_PET_SETTINGS: PetSettings = {
  enabled: true,
  size: "M",
  brandTheme: "deadletter",
  shortcut: "Ctrl+Shift+Space",
  pointAndChatShortcut: "CommandOrControl+Alt+S",
  sound: false,
  doNotDisturb: false,
  dndScheduleEnabled: false,
  dndStart: "22:00",
  dndEnd: "08:00",
  launchOnLogin: false,
  notifySteps: true,
  notifyDone: true,
  notifyFailed: true,
  notifyApprovals: true,
  notifyInput: true,
  recentPrompts: [],
};

export interface PetNotice {
  id: string;
  kind: "info" | "confirmation" | "input";
  title: string;
  summary: string;
  runId?: string;
  agentId?: string;
  actionId?: string;
  localFrame?: { runId: string; actionId: string };
  takeover?: boolean;
  transient?: boolean;
}

export type PetBridgeEvent =
  | { type: "prompt-sent"; prompt: string }
  | { type: "notice"; notice: PetNotice; queuedCount: number }
  | { type: "settings"; settings: PetSettings }
  | { type: "open-input" }
  | { type: "sleep"; sleeping: boolean };

export interface PointChatInitPayload {
  previewDataUrl: string;
  app: string;
  title: string;
  pid?: number;
  displayBounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
}

export interface PointChatSubmitPayload {
  rect: { x: number; y: number; width: number; height: number };
  prompt: string;
}
