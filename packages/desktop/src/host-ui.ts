export interface HostUiState {
  optedIn: boolean;
  mouseSpeed: "instant" | "fast" | "visible";
  confirmCategories: string[];
  masterBotId: string | null;
  machineId: string;
  executionMode?: "sandbox" | "protected_pc";
  policyRules?: unknown[];
  phase: "off" | "idle" | "controlling" | "paused";
  action: string;
  runId: string;
  agentId: string;
  shortcut: string;
  helper: "off" | "starting" | "running" | "failed" | "unknown";
  helperError?: string;
  gateway: "offline" | "pending" | "accepted" | "rejected";
  gatewayDetail?: string;
}

export interface HostLogUi {
  id: string;
  at: string;
  action: string;
  summary: string;
  ok: boolean;
  thumbnail?: string;
}

export const HOST_CONFIRM_CATEGORIES = [
  ["send_message", "Sending a message or email"],
  ["purchase", "Purchases and payments"],
  ["delete_file", "Deleting files"],
  ["password", "Typing into a password field"],
  ["terminal", "Running a terminal command"],
  ["system_settings", "Changing system settings"],
] as const;
