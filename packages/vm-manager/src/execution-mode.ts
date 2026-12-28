/**
 * Route a run to the Docker/Kubernetes VM (sandbox) or Protected PC host control.
 */

import type { ExecutionMode } from "@agentos/shared";

export interface VmExecutionRoute {
  mode: ExecutionMode;
  useVm: boolean;
  useHost: boolean;
  networkIsolation: boolean;
}

export function routeVmExecution(mode: ExecutionMode): VmExecutionRoute {
  if (mode === "protected_pc") {
    return { mode, useVm: false, useHost: true, networkIsolation: false };
  }
  return { mode: "sandbox", useVm: true, useHost: false, networkIsolation: true };
}

export function sandboxPolicyDefaults(): {
  l0: "allow";
  l1: "allow";
  l2: "confirm";
  l3: "pause";
} {
  return { l0: "allow", l1: "allow", l2: "confirm", l3: "pause" };
}

export function protectedPcPolicyDefaults(): {
  l0: "allow";
  l1: "allow";
  l2: "confirm";
  l3: "pause";
} {
  return { l0: "allow", l1: "allow", l2: "confirm", l3: "pause" };
}
