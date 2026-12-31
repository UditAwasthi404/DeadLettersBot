import { describe, expect, test } from "bun:test";
import type { ExecutionMode } from "./features/host/execution-mode.ts";
import { HOST_OPT_IN_FAILED, requestHostOptIn, switchExecutionMode } from "./host-opt-in.ts";

type State = { optedIn: boolean; executionMode: ExecutionMode };

function harness(options: {
  previous?: ExecutionMode;
  next?: ExecutionMode;
  optedIn?: boolean;
  agree?: boolean;
  optIn?: (enabled: boolean, host: State) => Promise<State>;
}) {
  const previous = options.previous ?? "sandbox";
  const host: State = { optedIn: options.optedIn ?? false, executionMode: previous };
  const ui = {
    mode: previous,
    host: { ...host },
    notices: [] as string[],
    errors: [] as string[],
    calls: [] as string[],
  };
  const run = () =>
    switchExecutionMode<State>({
      previous,
      next: options.next ?? "protected_pc",
      wasOptedIn: host.optedIn,
      optIn: async (enabled) => {
        const outcome = await requestHostOptIn({
          enabled,
          alreadyOptedIn: host.optedIn,
          confirm: () => options.agree ?? true,
          optIn: async (on) => {
            ui.calls.push(`optIn:${on}`);
            if (options.optIn) return options.optIn(on, host);
            host.optedIn = on;
            host.executionMode = on ? "protected_pc" : "sandbox";
            return { ...host };
          },
        });
        if (outcome.status !== "declined" && outcome.state) ui.host = outcome.state;
        return outcome;
      },
      applyMode: (mode) => {
        ui.calls.push(`apply:${mode}`);
        ui.mode = mode;
      },
      setHostMode: async (mode) => {
        ui.calls.push(`host:${mode}`);
        host.executionMode = mode;
        if (mode === "sandbox") host.optedIn = false;
        return { ...host };
      },
      onHostState: (state) => {
        ui.host = state;
      },
      onNotice: (message) => ui.notices.push(message),
      onError: (message) => ui.errors.push(message),
    });
  return { host, ui, run };
}

describe("host opt-in execution mode switch", () => {
  test("declining the confirm keeps the previous mode and host state", async () => {
    const { host, ui, run } = harness({ agree: false });
    expect(await run()).toBe("sandbox");
    expect(ui.mode).toBe("sandbox");
    expect(host).toEqual({ optedIn: false, executionMode: "sandbox" });
    expect(ui.host).toEqual({ optedIn: false, executionMode: "sandbox" });
    expect(ui.calls).toEqual([]);
    expect(ui.notices).toEqual([]);
    expect(ui.errors).toEqual([]);
  });

  test("announces Protected PC only after opt-in returns optedIn true", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { ui, run } = harness({
      optIn: async (on, host) => {
        await gate;
        host.optedIn = on;
        return { ...host };
      },
    });
    const pending = run();
    await Promise.resolve();
    expect(ui.mode).toBe("sandbox");
    expect(ui.notices).toEqual([]);
    release();
    expect(await pending).toBe("protected_pc");
    expect(ui.mode).toBe("protected_pc");
    expect(ui.host.optedIn).toBe(true);
    expect(ui.notices).toEqual(["Switched to Protected PC"]);
    expect(ui.errors).toEqual([]);
  });

  test("restores the previous mode when opt-in returns not opted in", async () => {
    const { host, ui, run } = harness({
      optIn: async (_on, host) => {
        host.executionMode = "protected_pc";
        return { ...host, optedIn: false };
      },
    });
    expect(await run()).toBe("sandbox");
    expect(ui.mode).toBe("sandbox");
    expect(host.executionMode).toBe("sandbox");
    expect(ui.calls).toContain("apply:sandbox");
    expect(ui.notices).toEqual([]);
    expect(ui.errors).toEqual([HOST_OPT_IN_FAILED]);
  });

  test("restores the previous mode when opt-in throws", async () => {
    const { host, ui, run } = harness({
      optIn: async (_on, host) => {
        host.optedIn = true;
        host.executionMode = "protected_pc";
        throw new Error("helper unavailable");
      },
    });
    expect(await run()).toBe("sandbox");
    expect(ui.mode).toBe("sandbox");
    expect(host).toEqual({ optedIn: false, executionMode: "sandbox" });
    expect(ui.host).toEqual({ optedIn: false, executionMode: "sandbox" });
    expect(ui.notices).toEqual([]);
    expect(ui.errors).toEqual(["helper unavailable"]);
  });

  test("switching to sandbox turns opt-in off", async () => {
    const { host, ui, run } = harness({ previous: "protected_pc", next: "sandbox", optedIn: true });
    expect(await run()).toBe("sandbox");
    expect(ui.mode).toBe("sandbox");
    expect(ui.calls).toContain("optIn:false");
    expect(host.optedIn).toBe(false);
    expect(ui.notices).toEqual(["Switched to Sandbox VM"]);
  });
});
