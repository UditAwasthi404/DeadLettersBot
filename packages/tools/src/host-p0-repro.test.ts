/**
 * Phase 1 P0 reproductions for the host executor.
 * These assert the desired behavior and fail while the bugs remain. Phase 2 makes them pass.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  type HostActuator,
  type HostDisplay,
  type HostElement,
  type HostExecState,
  type HostFrame,
  executeHostRequest,
} from "./host-computer.ts";

const display: HostDisplay = {
  id: "primary",
  index: 0,
  primary: true,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1,
  physicalX: 0,
  physicalY: 0,
};

const frame: HostFrame = {
  displayId: display.id,
  displayIndex: 0,
  imageWidth: 1280,
  imageHeight: 720,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1,
  physicalX: 0,
  physicalY: 0,
};

function readyState(patch: Partial<HostExecState> = {}): HostExecState {
  return {
    optedIn: true,
    master: true,
    phase: "controlling",
    mouseSpeed: "instant",
    pointerSpace: "physical",
    confirmCategories: [],
    approved: false,
    displays: [display],
    frame,
    hash: "before",
    halted: () => false,
    pollUser: () => null,
    ...patch,
  };
}

function shot(hash = "before") {
  return { jpegBase64: "jpeg", width: 1280, height: 720, hash };
}

function fakeActuator(patch: Partial<HostActuator> = {}): HostActuator {
  return {
    capture: async () => shot(),
    pointer: async () => ({ x: 40, y: 40, dipX: 40, dipY: 40 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [
      { id: "1", title: "Notes", app: "notes" },
      { id: "2", title: "Calendar", app: "calendar" },
    ],
    frontWindow: async () => "Notes",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    wait: async () => undefined,
    ...patch,
  };
}

const DRAG = { action: "drag", x: 640, y: 360, toX: 1000, toY: 600 };

async function dragPath(mouseSpeed: HostExecState["mouseSpeed"]) {
  let path: Array<{ x: number; y: number }> = [];
  const result = await executeHostRequest(
    DRAG,
    readyState({ mouseSpeed }),
    fakeActuator({
      drag: async (points) => {
        path = points.map(({ x, y }) => ({ x, y }));
      },
    }),
  );
  expect(result.ok).toBe(true);
  expect(path.length).toBeGreaterThan(0);
  return path;
}

describe("P0 early drag press", () => {
  // Driver contract: the Windows DragPath presses at the first point it receives.
  test("the Windows DragPath presses at parts[0]", () => {
    const driver = readFileSync(
      new URL("../../desktop/src/host-driver.ts", import.meta.url),
      "utf8",
    );
    const start = driver.indexOf("public static void DragPath(");
    const press = driver.indexOf("LEFTDOWN", start);
    expect(start).toBeGreaterThan(-1);
    expect(press).toBeGreaterThan(start);
    expect(/parts\[(\d+)\]/.exec(driver.slice(start, press))?.[1]).toBe("0");
  });

  test("an instant drag presses at the source", async () => {
    const path = await dragPath("instant");
    expect(path[0]).toEqual({ x: DRAG.x, y: DRAG.y });
  });

  for (const speed of ["fast", "visible"] as const) {
    test(`a ${speed} drag presses at the source`, async () => {
      const path = await dragPath(speed);
      expect(path[path.length - 1]).toEqual({ x: DRAG.toX, y: DRAG.toY });
      expect(path[0]).toEqual({ x: DRAG.x, y: DRAG.y });
    });
  }
});

type Change = "pixels" | "window" | "control";

function controls(clock: string): HostElement[] {
  return [
    {
      name: "Title",
      role: "Edit",
      scope: "window",
      x: 100,
      y: 100,
      w: 300,
      h: 30,
      enabled: true,
      value: "Draft",
      windowTitle: "Notes",
    },
    {
      name: clock,
      role: "Text",
      scope: "window",
      x: 900,
      y: 600,
      w: 80,
      h: 24,
      enabled: true,
      windowTitle: "Notes",
    },
  ];
}

async function interruptedType(change: Change) {
  let typed = "";
  const front = () => (typed && change === "window" ? "Calendar" : "Notes");
  const elements = () => controls(typed && change === "control" ? "Clock 10:01" : "Clock 10:00");
  const result = await executeHostRequest(
    { action: "type", element: "Title", text: "Quarterly plan" },
    readyState(),
    fakeActuator({
      capture: async () => ({
        ...shot(typed && change === "pixels" ? "after" : "before"),
        rawElements: elements(),
        frontWindow: front(),
        screenText: "Title Draft",
      }),
      elements: async () => elements(),
      frontWindow: async () => front(),
      typeText: async (text) => {
        typed = text;
      },
    }),
  );
  expect(typed).toBe("Quarterly plan");
  return result;
}

describe("P0 interrupted write", () => {
  test("an unrelated pixel change does not verify typing", async () => {
    expect((await interruptedType("pixels")).verified).not.toBe(true);
  });

  test("an unrelated window change does not verify typing", async () => {
    expect((await interruptedType("window")).verified).not.toBe(true);
  });

  test("an unrelated control change does not verify typing", async () => {
    expect((await interruptedType("control")).verified).not.toBe(true);
  });

  test("a drag with no observed effect is not verified", async () => {
    let dragged = false;
    const result = await executeHostRequest(
      DRAG,
      readyState(),
      fakeActuator({
        drag: async () => {
          dragged = true;
        },
      }),
    );
    expect(dragged).toBe(true);
    expect(result.verified).not.toBe(true);
  });

  test("a focus that leaves the old window in front is not verified", async () => {
    let focused = "";
    const result = await executeHostRequest(
      { action: "focus", windowId: "2" },
      readyState(),
      fakeActuator({
        focusWindow: async (id) => {
          focused = id;
        },
      }),
    );
    expect(focused).toBe("2");
    expect(result.verified).not.toBe(true);
  });

  test("a window-opening run that opens no window is not verified", async () => {
    let ran = "";
    const result = await executeHostRequest(
      { action: "run", command: "Start-Process calc" },
      readyState(),
      fakeActuator({
        runCommand: async (command) => {
          ran = command;
          return { exitCode: 0, output: "", timedOut: false };
        },
      }),
    );
    expect(ran).toBe("Start-Process calc");
    expect(result.verified).not.toBe(true);
  });
});

describe("P0 unproven effects", () => {
  const blink = (done: () => boolean) => async () => ({
    ...shot(done() ? "after" : "before"),
    frontWindow: "Notes",
    rawElements: controls(done() ? "Clock 10:01" : "Clock 10:00"),
  });

  test("a blink and an unrelated clock do not verify a click", async () => {
    let clicks = 0;
    const result = await executeHostRequest(
      { action: "click", element: "Title" },
      readyState(),
      fakeActuator({
        elements: async () => controls(clicks ? "Clock 10:01" : "Clock 10:00"),
        capture: blink(() => clicks > 0),
        button: async () => {
          clicks += 1;
        },
      }),
    );
    expect(clicks).toBe(1);
    expect(result.verified).not.toBe(true);
  });

  test("a process spawn without its window does not verify a launch", async () => {
    let launched = "";
    const result = await executeHostRequest(
      { action: "launch", target: "Calculator" },
      readyState(),
      fakeActuator({
        launchApp: async (target) => {
          launched = target;
          return undefined;
        },
      }),
    );
    expect(launched).toBe("Calculator");
    expect(result.verified).not.toBe(true);
  });
});
