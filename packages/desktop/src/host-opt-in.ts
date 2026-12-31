import type { ExecutionMode } from "./features/host/execution-mode.ts";

export interface HostOptInState {
  optedIn: boolean;
}

export type HostOptInOutcome<S extends HostOptInState> =
  | { status: "ok"; state: S }
  | { status: "declined" }
  | { status: "failed"; error: string; state?: S };

export const HOST_OPT_IN_FAILED = "Could not turn on control of this computer.";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function requestHostOptIn<S extends HostOptInState>(input: {
  enabled: boolean;
  alreadyOptedIn: boolean;
  confirm: () => boolean;
  optIn: (enabled: boolean) => Promise<S>;
}): Promise<HostOptInOutcome<S>> {
  const { enabled } = input;
  if (enabled && !input.alreadyOptedIn && !input.confirm()) return { status: "declined" };
  try {
    const state = await input.optIn(enabled);
    if (state?.optedIn === enabled) return { status: "ok", state };
    return {
      status: "failed",
      error: enabled ? HOST_OPT_IN_FAILED : "Could not turn off control of this computer.",
      ...(state ? { state } : {}),
    };
  } catch (err) {
    return { status: "failed", error: errorMessage(err) };
  }
}

export interface ExecutionModeSwitchDeps<S extends HostOptInState> {
  previous: ExecutionMode;
  next: ExecutionMode;
  wasOptedIn: boolean;
  optIn: (enabled: boolean) => Promise<HostOptInOutcome<S>>;
  applyMode: (mode: ExecutionMode) => void;
  setHostMode: (mode: ExecutionMode) => Promise<S>;
  onHostState: (state: S) => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}

export async function switchExecutionMode<S extends HostOptInState>(
  deps: ExecutionModeSwitchDeps<S>,
): Promise<ExecutionMode> {
  const { previous, next } = deps;

  async function restore() {
    deps.applyMode(previous);
    try {
      deps.onHostState(await deps.setHostMode(previous));
    } catch {
      // Keep the original failure visible.
    }
  }

  if (next === "sandbox") {
    deps.applyMode(next);
    try {
      deps.onHostState(await deps.setHostMode(next));
    } catch (err) {
      deps.onError(errorMessage(err));
    }
    await deps.optIn(false);
    deps.onNotice("Switched to Sandbox VM");
    return next;
  }

  const outcome = await deps.optIn(true);
  if (outcome.status === "declined") return previous;
  if (outcome.status === "failed" || outcome.state.optedIn !== true) {
    await restore();
    deps.onError(outcome.status === "failed" ? outcome.error : HOST_OPT_IN_FAILED);
    return previous;
  }

  try {
    const state = await deps.setHostMode(next);
    if (state?.optedIn !== true) throw new Error(HOST_OPT_IN_FAILED);
    deps.onHostState(state);
  } catch (err) {
    if (!deps.wasOptedIn) await deps.optIn(false);
    await restore();
    deps.onError(errorMessage(err));
    return previous;
  }

  deps.applyMode(next);
  deps.onNotice("Switched to Protected PC");
  return next;
}
