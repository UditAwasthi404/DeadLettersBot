import { describe, expect, it } from "vitest";
import {
  advanceTestRun,
  pauseTestRun,
  resumeTestRun,
  startTestRun,
  stopTestRun,
  takeOverTestRun,
} from "./test-run.ts";

describe("onboarding live test run", () => {
  it("advances narration and honors pause, take over, resume, and stop", () => {
    let state = startTestRun(false);
    expect(state.narration).toBe("Opening Notepad…");
    state = pauseTestRun(state);
    expect(state.phase).toBe("paused");
    state = takeOverTestRun(state);
    expect(state.practicedTakeOver).toBe(true);
    state = resumeTestRun(state, false);
    expect(state.phase).toBe("running");
    state = advanceTestRun(state, false);
    state = advanceTestRun(state, false);
    expect(state.phase).toBe("done");
    expect(stopTestRun(startTestRun(true)).narration).toMatch(/Stopped/);
  });
});
