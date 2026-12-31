/** Versioned execution placement. Model selection stays independent. */

export const PLACEMENT_VERSION = 1 as const;

export type PlacementKind = "chat" | "local_vm" | "cloud_vm" | "on_my_pc" | "auto";

export type HandoffPolicy = "manual" | "unattended";

export type LegacySurface = "chat" | "vm" | "host";

export interface PlacementRequest {
  version: typeof PLACEMENT_VERSION;
  placement: PlacementKind;
  deviceId?: string;
  handoffPolicy?: HandoffPolicy;
}

export interface PlacementResolution {
  requested: PlacementKind;
  resolved: Exclude<PlacementKind, "auto">;
  surface: LegacySurface;
  deviceId: string | null;
  reason: string;
  privacy: "none" | "local-vm" | "cloud-vm" | "physical-pc";
  available: boolean;
  costHint: string;
}

export function isPlacementKind(value: unknown): value is PlacementKind {
  return (
    value === "chat" ||
    value === "local_vm" ||
    value === "cloud_vm" ||
    value === "on_my_pc" ||
    value === "auto"
  );
}

export function parsePlacementRequest(value: unknown): PlacementRequest | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.version !== undefined && row.version !== PLACEMENT_VERSION) return null;
  if (!isPlacementKind(row.placement)) return null;
  const request: PlacementRequest = { version: PLACEMENT_VERSION, placement: row.placement };
  if (typeof row.deviceId === "string" && row.deviceId.trim()) request.deviceId = row.deviceId.trim().slice(0, 80);
  if (row.handoffPolicy === "manual" || row.handoffPolicy === "unattended") {
    request.handoffPolicy = row.handoffPolicy;
  }
  return request;
}

/** Map a legacy chat/vm/host surface onto a placement. Ambiguous vm needs the deployment. */
export function placementFromLegacy(
  surface: LegacySurface | undefined,
  deployment: "local" | "cloud" = "local",
): PlacementKind | null {
  if (surface === "chat") return "chat";
  if (surface === "host") return "on_my_pc";
  if (surface === "vm") return deployment === "cloud" ? "cloud_vm" : "local_vm";
  return null;
}

export function surfaceForPlacement(placement: Exclude<PlacementKind, "auto">): LegacySurface {
  if (placement === "on_my_pc") return "host";
  if (placement === "chat") return "chat";
  return "vm";
}
