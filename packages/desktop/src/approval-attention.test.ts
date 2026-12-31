import { describe, expect, test } from "bun:test";
import {
  type AttentionWindow,
  incomingApprovalSignal,
  outgoingApprovalSignal,
  raiseWindow,
} from "./approval-attention.ts";

function fakeWindow(state: {
  minimized?: boolean;
  visible?: boolean;
  focused?: boolean;
  allowFocus?: boolean;
}) {
  const calls: string[] = [];
  const now = {
    minimized: state.minimized ?? false,
    visible: state.visible ?? true,
    focused: state.focused ?? false,
    top: false,
  };
  const win: AttentionWindow = {
    isDestroyed: () => false,
    isMinimized: () => now.minimized,
    isVisible: () => now.visible,
    isFocused: () => now.focused,
    isAlwaysOnTop: () => now.top,
    restore: () => {
      now.minimized = false;
      calls.push("restore");
    },
    show: () => {
      now.visible = true;
      calls.push("show");
    },
    focus: () => {
      now.focused = state.allowFocus ?? true;
      calls.push("focus");
    },
    moveTop: () => calls.push("moveTop"),
    setAlwaysOnTop: (flag) => {
      now.top = flag;
      calls.push(`top:${flag}`);
    },
    flashFrame: () => calls.push("flash"),
  };
  return { win, calls, now };
}

describe("raiseWindow", () => {
  test("restores a minimized window and drops the temporary topmost state", () => {
    const { win, calls, now } = fakeWindow({ minimized: true });
    const timers: Array<() => void> = [];
    expect(raiseWindow(win, (run) => timers.push(run))).toBe(true);
    expect(calls).toEqual(["restore", "show", "top:true", "moveTop", "focus"]);
    for (const run of timers) run();
    expect(now.top).toBe(false);
    expect(calls).not.toContain("flash");
  });

  test("shows a hidden window and flashes when focus is refused", () => {
    const { win, calls, now } = fakeWindow({ visible: false, allowFocus: false });
    const timers: Array<() => void> = [];
    raiseWindow(win, (run) => timers.push(run));
    for (const run of timers) run();
    expect(now.visible).toBe(true);
    expect(calls).toContain("flash");
  });

  test("leaves a focused window alone", () => {
    const { win, calls } = fakeWindow({ focused: true });
    raiseWindow(win);
    expect(calls).toEqual([]);
    expect(raiseWindow(null)).toBe(false);
  });
});

describe("approval signals", () => {
  test("reads requests and endings from the gateway", () => {
    expect(incomingApprovalSignal({ type: "needsApproval", runId: "r", actionId: "a" })).toEqual({
      kind: "ask",
      key: "r:a",
      runId: "r",
    });
    expect(incomingApprovalSignal({ type: "toolEnd", runId: "r" })).toEqual({
      kind: "ended",
      runId: "r",
    });
    expect(incomingApprovalSignal({ type: "activity", runId: "r" })).toBeNull();
    expect(incomingApprovalSignal({ type: "needsApproval" })).toBeNull();
  });

  test("treats handoffs as requests", () => {
    expect(incomingApprovalSignal({ type: "secureHandoff", runId: "r" })).toEqual({
      kind: "ask",
      key: "r:handoff",
      runId: "r",
    });
    expect(outgoingApprovalSignal({ type: "returnToBot", runId: "r" })).toEqual({
      kind: "answered",
      key: "r:handoff",
      runId: "r",
    });
  });

  test("reads the user's answer", () => {
    expect(outgoingApprovalSignal({ type: "approve", runId: "r", actionId: "a" })?.kind).toBe(
      "answered",
    );
    expect(outgoingApprovalSignal({ type: "interrupt", runId: "r" })?.kind).toBe("ended");
    expect(outgoingApprovalSignal({ type: "sendPrompt" })).toBeNull();
  });
});
