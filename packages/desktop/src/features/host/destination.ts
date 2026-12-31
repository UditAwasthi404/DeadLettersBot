import type { ComposerSurface } from "../../composer-suggest.ts";

export type PlacementChoice = "chat" | "local_vm" | "cloud_vm" | "on_my_pc" | "auto";

export type DestinationChoice = {
  value: PlacementChoice;
  surface: ComposerSurface;
  label: string;
  description: string;
  privacy: string;
};

export const DESTINATION_CHOICES: readonly DestinationChoice[] = [
  {
    value: "chat",
    surface: "chat",
    label: "Chat",
    description: "Answers in chat with no computer input.",
    privacy: "No screen or files leave this chat.",
  },
  {
    value: "local_vm",
    surface: "vm",
    label: "Local VM",
    description: "Works in the isolated VM browser on this PC.",
    privacy: "Local VM stays on this computer. The physical desktop is not used.",
  },
  {
    value: "cloud_vm",
    surface: "vm",
    label: "Cloud VM",
    description: "Works in the isolated cloud VM and continues if this PC disconnects.",
    privacy: "Cloud VM uses the hosted workspace. Local files stay here unless you approve a transfer.",
  },
  {
    value: "on_my_pc",
    surface: "host",
    label: "On My PC",
    description: "Works on this computer.",
    privacy: "On My PC uses the selected physical desktop after explicit permission.",
  },
  {
    value: "auto",
    surface: "vm",
    label: "Auto",
    description: "Chooses Local VM while this PC is online, otherwise Cloud VM.",
    privacy: "Auto asks before moving data, increasing cost, or using this PC.",
  },
];

export function destinationLabel(surface: ComposerSurface | PlacementChoice): string {
  const byPlacement = DESTINATION_CHOICES.find((choice) => choice.value === surface);
  if (byPlacement) return byPlacement.label;
  if (surface === "host") return "On My PC";
  if (surface === "vm") return "Local VM";
  return "Chat";
}

export function surfaceForPlacement(placement: PlacementChoice): ComposerSurface {
  return DESTINATION_CHOICES.find((choice) => choice.value === placement)?.surface ?? "chat";
}

export function placementFromSurface(surface: ComposerSurface): PlacementChoice {
  if (surface === "host") return "on_my_pc";
  if (surface === "vm") return "local_vm";
  return "chat";
}

export type DestinationReadiness = {
  hostReady?: boolean;
  vmReady?: boolean;
  cloudReady?: boolean;
  hostUnavailableReason?: string;
  vmUnavailableReason?: string;
  cloudUnavailableReason?: string;
};

export function destinationUnavailableReason(
  surface: ComposerSurface | PlacementChoice,
  readiness: DestinationReadiness,
): string | null {
  const placement =
    surface === "host" || surface === "vm" || surface === "chat" ? placementFromSurface(surface) : surface;
  if (placement === "on_my_pc" && readiness.hostReady === false) {
    return (
      readiness.hostUnavailableReason?.trim() ||
      "On My PC needs control turned on for the master agent on a connected computer."
    );
  }
  if ((placement === "local_vm" || placement === "auto") && readiness.vmReady === false && placement !== "auto") {
    return readiness.vmUnavailableReason?.trim() || "The local VM browser is not ready right now.";
  }
  if (placement === "cloud_vm" && readiness.cloudReady === false) {
    return readiness.cloudUnavailableReason?.trim() || "Cloud VM needs a configured cloud backend.";
  }
  return null;
}
