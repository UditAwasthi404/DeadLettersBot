import type { HostUiState } from "./host-ui.ts";

export type HostFix = "master" | "opt-in" | "connect" | "helper" | "gateway" | "resume" | null;

export interface HostControlStatus {
  line: string;
  ready: boolean;
  fix: HostFix;
  fixLabel: string;
}

/** What Settings and the chat banner show. Ready is exactly one sentence. */
export function hostControlStatus(input: {
  hostMaster: boolean;
  /** "account" is the Settings card. "bot" is the open chat. */
  scope?: "account" | "bot";
  optedIn: boolean;
  socketConnected: boolean;
  gateway: HostUiState["gateway"];
  gatewayDetail?: string;
  helper: HostUiState["helper"];
  helperError?: string;
  phase: HostUiState["phase"];
}): HostControlStatus {
  if (!input.hostMaster) {
    return {
      line:
        input.scope === "account"
          ? "Host control: no bot is the master"
          : "Host control: this bot is not the master",
      ready: false,
      fix: "master",
      fixLabel: "Make master",
    };
  }
  if (!input.optedIn || input.phase === "off") {
    return {
      line: "Host control: off — turn on Control this computer",
      ready: false,
      fix: "opt-in",
      fixLabel: "Turn on control of this PC",
    };
  }
  if (!input.socketConnected || input.gateway === "offline") {
    return {
      line: "Host control: desktop is not connected to the gateway",
      ready: false,
      fix: "connect",
      fixLabel: "Reconnect",
    };
  }
  if (input.gateway === "rejected") {
    return {
      line: `Host control: the gateway rejected this desktop${input.gatewayDetail ? ` — ${input.gatewayDetail}` : ""}`,
      ready: false,
      fix: "gateway",
      fixLabel: "Retry link",
    };
  }
  if (input.gateway === "pending") {
    return {
      line: "Host control: on, waiting for the gateway",
      ready: false,
      fix: "gateway",
      fixLabel: "Retry link",
    };
  }
  if (input.helper === "failed") {
    const detail = input.helperError?.trim();
    return {
      line: `Host control: helper failed to start${detail ? ` — ${detail}` : ""}`,
      ready: false,
      fix: "helper",
      fixLabel: "Retry helper",
    };
  }
  if (input.phase === "controlling") {
    return {
      line: "Host control: on, connected, controlling this PC",
      ready: true,
      fix: null,
      fixLabel: "",
    };
  }
  if (input.phase === "paused") {
    return {
      line: "Host control: on, connected, paused",
      ready: true,
      fix: "resume",
      fixLabel: "Resume",
    };
  }
  if (input.helper !== "running") {
    return {
      line: "Host control: on, connected, starting the helper",
      ready: true,
      fix: null,
      fixLabel: "",
    };
  }
  return {
    line: "Host control: on, connected, helper running",
    ready: true,
    fix: null,
    fixLabel: "",
  };
}
