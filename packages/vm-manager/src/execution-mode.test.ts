import { describe, expect, test } from "bun:test";
import {
  protectedPcPolicyDefaults,
  routeVmExecution,
  sandboxPolicyDefaults,
} from "./execution-mode.ts";

describe("VM execution mode routing", () => {
  test("sandbox uses the Docker VM with network isolation", () => {
    expect(routeVmExecution("sandbox")).toEqual({
      mode: "sandbox",
      useVm: true,
      useHost: false,
      networkIsolation: true,
    });
  });

  test("Protected PC uses host control and not the VM", () => {
    expect(routeVmExecution("protected_pc")).toEqual({
      mode: "protected_pc",
      useVm: false,
      useHost: true,
      networkIsolation: false,
    });
  });

  test("both modes share L0–L3 policy defaults", () => {
    expect(sandboxPolicyDefaults()).toEqual(protectedPcPolicyDefaults());
    expect(sandboxPolicyDefaults().l3).toBe("pause");
  });
});
