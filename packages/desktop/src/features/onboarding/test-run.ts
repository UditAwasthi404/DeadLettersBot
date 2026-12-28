export type TestRunPhase = "idle" | "running" | "paused" | "takeover" | "stopped" | "done";

export type TestRunState = {
  phase: TestRunPhase;
  narration: string;
  practicedPause: boolean;
  practicedTakeOver: boolean;
};

export const TEST_RUN_SCRIPT = ["Opening Notepad…", "Typing one line…", "Done."] as const;

export const SANDBOX_TEST_SCRIPT = ["Opening browser…", "Typing one line…", "Done."] as const;

export function initialTestRun(): TestRunState {
  return {
    phase: "idle",
    narration: "",
    practicedPause: false,
    practicedTakeOver: false,
  };
}

export function startTestRun(sandbox: boolean): TestRunState {
  return {
    phase: "running",
    narration: sandbox ? SANDBOX_TEST_SCRIPT[0] : TEST_RUN_SCRIPT[0],
    practicedPause: false,
    practicedTakeOver: false,
  };
}

export function advanceTestRun(state: TestRunState, sandbox: boolean): TestRunState {
  if (state.phase !== "running") return state;
  const script: readonly string[] = sandbox ? SANDBOX_TEST_SCRIPT : TEST_RUN_SCRIPT;
  const index = script.indexOf(state.narration);
  const next = script[Math.min(Math.max(index, 0) + 1, script.length - 1)] ?? "Done.";
  if (next === "Done.") {
    return { ...state, phase: "done", narration: "Done." };
  }
  return { ...state, narration: next };
}

export function pauseTestRun(state: TestRunState): TestRunState {
  if (state.phase !== "running") return state;
  return {
    ...state,
    phase: "paused",
    narration: "Paused. You can take over.",
    practicedPause: true,
  };
}

export function takeOverTestRun(state: TestRunState): TestRunState {
  if (state.phase !== "running" && state.phase !== "paused") return state;
  return {
    ...state,
    phase: "takeover",
    narration: "You have the mouse. Resume when you are ready.",
    practicedTakeOver: true,
  };
}

export function resumeTestRun(state: TestRunState, sandbox: boolean): TestRunState {
  if (state.phase !== "paused" && state.phase !== "takeover") return state;
  const script = sandbox ? SANDBOX_TEST_SCRIPT : TEST_RUN_SCRIPT;
  const narration =
    state.narration === "Paused. You can take over." ||
    state.narration.startsWith("You have the mouse")
      ? script[1]
      : state.narration;
  return { ...state, phase: "running", narration };
}

export function stopTestRun(state: TestRunState): TestRunState {
  if (state.phase === "idle" || state.phase === "done") return state;
  return { ...state, phase: "stopped", narration: "Stopped. You can run the test again." };
}
