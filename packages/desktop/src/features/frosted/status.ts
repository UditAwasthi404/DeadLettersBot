import type { ComposerSurface } from "../../composer-suggest.ts";

export type FrostedStatus = {
  pc: string;
  pcOn: boolean;
  vm: string;
  vmOn: boolean;
  model: string;
  mode: string;
};

/** Right-rail labels for the frosted look. "Default" matches an unset model. */
export function frostedStatus(input: {
  pcReady: boolean;
  surface: ComposerSurface;
  modelLabel: string;
}): FrostedStatus {
  const model = input.modelLabel.trim();
  return {
    pc: input.pcReady ? "Connected" : "Off",
    pcOn: input.pcReady,
    vm: input.surface === "vm" ? "Awake" : "Asleep",
    vmOn: input.surface === "vm",
    model: !model || model === "Default model" ? "Default" : model,
    mode: input.surface === "chat" ? "Standard" : input.surface === "host" ? "On My PC" : "Local VM",
  };
}
