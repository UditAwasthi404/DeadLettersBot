/**
 * Sandbox (Docker VM) vs Protected PC routing and policy defaults.
 */

import type { ExecutionMode, LocalMachineAccess, PolicyTier } from "@agentos/shared";
import { parseExecutionMode } from "@agentos/shared";

export interface ExecutionRoute {
  mode: ExecutionMode;
  backend: "vm" | "host";
  hostComputerAllowed: boolean;
  isolateUserInput: boolean;
  defaultTier: PolicyTier;
  l1: "allow" | "confirm";
  l2: "confirm";
  l3: "pause";
}

export function defaultPolicyForMode(
  mode: ExecutionMode,
): Pick<ExecutionRoute, "defaultTier" | "l1" | "l2" | "l3"> {
  if (mode === "protected_pc") {
    return { defaultTier: 1, l1: "allow", l2: "confirm", l3: "pause" };
  }
  return { defaultTier: 1, l1: "allow", l2: "confirm", l3: "pause" };
}

export function resolveExecutionMode(input: {
  explicit?: unknown;
  env?: Record<string, string | undefined>;
  hostControlEnabled?: boolean;
  localMachineAccess?: LocalMachineAccess;
}): ExecutionMode {
  if (input.localMachineAccess === "never") return "sandbox";
  const fromEnv = parseExecutionMode(input.env?.AGENTOS_EXECUTION_MODE, "sandbox");
  if (input.explicit === "sandbox" || input.explicit === "protected_pc") return input.explicit;
  if (input.env?.AGENTOS_EXECUTION_MODE) return fromEnv;
  if (input.hostControlEnabled) return "protected_pc";
  return "sandbox";
}

export function routeExecutionMode(input: {
  mode: ExecutionMode;
  hostControlEnabled?: boolean;
  localMachineAccess?: LocalMachineAccess;
}): ExecutionRoute {
  const defaults = defaultPolicyForMode(input.mode);
  if (input.mode === "protected_pc" && input.localMachineAccess !== "never") {
    const hostOn = input.hostControlEnabled !== false;
    return {
      mode: "protected_pc",
      backend: hostOn ? "host" : "vm",
      hostComputerAllowed: hostOn,
      isolateUserInput: false,
      ...defaults,
      l1: input.localMachineAccess === "always_confirm" ? "confirm" : "allow",
    };
  }
  return {
    mode: "sandbox",
    backend: "vm",
    hostComputerAllowed: false,
    isolateUserInput: true,
    ...defaults,
  };
}
