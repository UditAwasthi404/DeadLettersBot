/**
 * Resolve a versioned placement request. Model pins stay independent.
 * Older workers that ignore placement are rejected by requiring a resolved value.
 */
import {
  type HandoffPolicy,
  type LegacySurface,
  type PlacementKind,
  type PlacementRequest,
  type PlacementResolution,
  parsePlacementRequest,
  placementFromLegacy,
  surfaceForPlacement,
} from "@agentos/shared";

export interface PlacementAvailability {
  deployment: "local" | "cloud";
  localVmReady: boolean;
  cloudVmReady: boolean;
  hostReady: boolean;
  pairedDeviceId?: string | null;
  cloudConfigured: boolean;
}

export function readTurnPlacement(input: unknown): PlacementRequest | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const parsed = parsePlacementRequest(row.placement);
  if (parsed) return parsed;
  const surface =
    row.surface === "chat" || row.surface === "vm" || row.surface === "host"
      ? row.surface
      : row.destination === "chat" || row.destination === "vm" || row.destination === "host"
        ? row.destination
        : undefined;
  const placement = placementFromLegacy(surface, "local");
  return placement ? { version: 1, placement } : null;
}

export function resolvePlacement(
  request: PlacementRequest | null,
  availability: PlacementAvailability,
): PlacementResolution {
  const requested = request?.placement ?? "auto";
  const deviceId = request?.deviceId ?? availability.pairedDeviceId ?? null;
  if (requested === "chat") {
    return done("chat", "chat", deviceId, "Chat uses no computer input.", "none", true, "No computer cost.");
  }
  if (requested === "on_my_pc") {
    return done(
      "on_my_pc",
      "on_my_pc",
      deviceId,
      availability.hostReady
        ? "On My PC stays on the selected interactive device."
        : "On My PC waits for that exact interactive device.",
      "physical-pc",
      availability.hostReady,
      "Uses this PC. No cloud VM charge.",
    );
  }
  if (requested === "local_vm") {
    return done(
      "local_vm",
      "local_vm",
      deviceId,
      availability.localVmReady
        ? "Local VM runs in Docker on the paired PC."
        : "Local VM is queued for this device until Docker is ready.",
      "local-vm",
      availability.localVmReady,
      "Uses local Docker. No Azure VM charge.",
    );
  }
  if (requested === "cloud_vm") {
    const ready = availability.cloudConfigured && availability.cloudVmReady;
    return done(
      "cloud_vm",
      "cloud_vm",
      null,
      ready
        ? "Cloud VM runs on the persistent backend and continues if this PC disconnects."
        : "Cloud VM needs a configured cloud backend.",
      "cloud-vm",
      ready,
      "Cloud VM uses the hosted Linux workspace. See the Azure cost estimate.",
    );
  }
  // Auto: prefer Local VM while online, Cloud VM for unattended work.
  if (availability.localVmReady) {
    return done(
      "auto",
      "local_vm",
      deviceId,
      "Auto chose Local VM because this PC is online.",
      "local-vm",
      true,
      "Uses local Docker. No Azure VM charge.",
    );
  }
  if (availability.cloudConfigured && availability.cloudVmReady) {
    return done(
      "auto",
      "cloud_vm",
      null,
      "Auto chose Cloud VM because Local VM is offline.",
      "cloud-vm",
      true,
      "Cloud VM uses the hosted Linux workspace. See the Azure cost estimate.",
    );
  }
  return done(
    "auto",
    "local_vm",
    deviceId,
    "Auto is waiting for Local VM or a configured Cloud VM.",
    "local-vm",
    false,
    "No destination is ready.",
  );
}

function done(
  requested: PlacementKind,
  resolved: Exclude<PlacementKind, "auto">,
  deviceId: string | null,
  reason: string,
  privacy: PlacementResolution["privacy"],
  available: boolean,
  costHint: string,
): PlacementResolution {
  return {
    requested,
    resolved,
    surface: surfaceForPlacement(resolved),
    deviceId,
    reason,
    privacy,
    available,
    costHint,
  };
}

export function legacySurfaceOf(resolution: PlacementResolution): LegacySurface {
  return resolution.surface;
}

export function defaultHandoffPolicy(request: PlacementRequest | null): HandoffPolicy {
  return request?.handoffPolicy === "unattended" ? "unattended" : "manual";
}

export function olderWorkerIgnoresPlacement(input: unknown): boolean {
  if (!input || typeof input !== "object") return false;
  const row = input as Record<string, unknown>;
  return row.placement != null && row.resolvedPlacement == null;
}
