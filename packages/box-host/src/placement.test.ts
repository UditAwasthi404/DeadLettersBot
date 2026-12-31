import { describe, expect, test } from "bun:test";
import { parsePlacementRequest, placementFromLegacy } from "@agentos/shared";
import { olderWorkerIgnoresPlacement, readTurnPlacement, resolvePlacement } from "./placement.ts";

const local = {
  deployment: "local" as const,
  localVmReady: true,
  cloudVmReady: false,
  hostReady: true,
  pairedDeviceId: "pc-1",
  cloudConfigured: false,
};

describe("placement contracts", () => {
  test("keeps legacy vm and host surfaces compatible", () => {
    expect(placementFromLegacy("vm", "local")).toBe("local_vm");
    expect(placementFromLegacy("vm", "cloud")).toBe("cloud_vm");
    expect(placementFromLegacy("host")).toBe("on_my_pc");
    expect(readTurnPlacement({ surface: "vm" })?.placement).toBe("local_vm");
    expect(readTurnPlacement({ destination: "host" })?.placement).toBe("on_my_pc");
  });

  test("rejects an unknown placement version", () => {
    expect(parsePlacementRequest({ version: 2, placement: "cloud_vm" })).toBeNull();
  });

  test("auto prefers local VM and never silently relocates On My PC", () => {
    expect(resolvePlacement({ version: 1, placement: "auto" }, local).resolved).toBe("local_vm");
    const host = resolvePlacement({ version: 1, placement: "on_my_pc" }, { ...local, hostReady: false });
    expect(host.resolved).toBe("on_my_pc");
    expect(host.available).toBe(false);
    expect(resolvePlacement({ version: 1, placement: "cloud_vm" }, local).available).toBe(false);
  });

  test("an older worker cannot ignore a placement request", () => {
    expect(olderWorkerIgnoresPlacement({ placement: { version: 1, placement: "cloud_vm" } })).toBe(true);
    expect(
      olderWorkerIgnoresPlacement({
        placement: { version: 1, placement: "cloud_vm" },
        resolvedPlacement: "cloud_vm",
      }),
    ).toBe(false);
  });
});
