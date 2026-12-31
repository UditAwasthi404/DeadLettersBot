import { describe, expect, test } from "bun:test";
import {
  LatestFrameBuffer,
  continuousPerceptionEnabled,
  controlSignature,
  observationInvalidated,
  FOREGROUND_WATCH_SCRIPT,
  startContinuousPerception,
  startForegroundWatch,
} from "./host-perception.ts";

describe("continuous perception", () => {
  test("stays off unless the flag is exactly 1", () => {
    expect(continuousPerceptionEnabled({})).toBe(false);
    expect(continuousPerceptionEnabled({ AGENTOS_HOST_CONTINUOUS_PERCEPTION: "1" })).toBe(true);
  });

  test("drops an obsolete frame and ignores a caret-only change", () => {
    const buffer = new LatestFrameBuffer();
    const controls = controlSignature("Notepad", ["Save", "Edit"]);
    buffer.push({ at: 1, front: "Notepad", controls, generation: 1 });
    buffer.push({ at: 2, front: "Notepad", controls, generation: 1 });
    expect(buffer.stats(2).dropped).toBe(0);
    buffer.push({ at: 3, front: "Notepad", controls, generation: 0 });
    expect(buffer.current()?.generation).toBe(1);
    expect(buffer.stats(3).dropped).toBe(1);
    const same = { at: 4, front: "Notepad", controls, generation: 2 };
    expect(observationInvalidated(buffer.current(), same)).toBe(false);
    expect(
      observationInvalidated(buffer.current(), {
        at: 5,
        front: "Calculator",
        controls: controlSignature("Calculator", ["Save"]),
        generation: 3,
      }),
    ).toBe(true);
  });

  test("stops reading after stop and never needs an input method", async () => {
    const buffer = new LatestFrameBuffer();
    let reads = 0;
    const handle = startContinuousPerception(
      {
        frontWindow: async () => {
          reads += 1;
          return "Notepad";
        },
        elements: async () => [{ name: "Edit" }],
      },
      buffer,
      { active: () => false },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    handle.stop();
    const after = reads;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(reads).toBe(after);
    expect(buffer.current()).toBeNull();
  });

  test("foreground watch stays read-only and refreshes on a focus event", async () => {
    expect(FOREGROUND_WATCH_SCRIPT).toContain("SetWinEventHook");
    expect(FOREGROUND_WATCH_SCRIPT).not.toMatch(/SendInput|mouse_event|keybd_event/);
    expect(startForegroundWatch("linux")).toBeNull();
    const buffer = new LatestFrameBuffer();
    let reads = 0;
    let pending = false;
    const handle = startContinuousPerception(
      {
        frontWindow: async () => {
          reads += 1;
          return "Notepad";
        },
        elements: async () => [{ name: "Edit" }],
      },
      buffer,
      {
        active: () => false,
        watch: {
          changed: () => {
            const next = pending;
            pending = false;
            return next;
          },
          stop: () => undefined,
        },
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    const before = reads;
    pending = true;
    await new Promise((resolve) => setTimeout(resolve, 50));
    handle.stop();
    expect(reads).toBeGreaterThan(before);
  });
});
