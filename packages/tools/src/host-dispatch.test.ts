import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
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

const settings: HostElement = {
  name: "Settings",
  role: "Button",
  scope: "window",
  x: 100,
  y: 100,
  w: 80,
  h: 24,
  enabled: true,
  windowTitle: "App",
};

const titleField: HostElement = {
  name: "Title",
  role: "Edit",
  scope: "window",
  x: 80,
  y: 80,
  w: 200,
  h: 24,
  enabled: true,
  focused: true,
  value: "draft notes",
  windowTitle: "App",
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

function fakeActuator(patch: Partial<HostActuator> = {}): HostActuator {
  return {
    capture: async () => ({
      jpegBase64: "jpeg",
      width: 1280,
      height: 720,
      hash: "before",
      rawElements: [settings],
      frontWindow: "App",
    }),
    pointer: async () => ({ x: 40, y: 40, dipX: 40, dipY: 40 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [{ id: "1", title: "App", app: "app" }],
    frontWindow: async () => "App",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    wait: async () => undefined,
    elements: async () => [settings],
    ...patch,
  };
}

describe("dispatch dispositions", () => {
  test("a blocked locator causes zero fallback inputs", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Settings" },
      readyState(),
      fakeActuator({
        uiaAct: async () => {
          events.push("uia");
          return {
            ok: false,
            used: "blocked",
            disposition: "blocked",
            issued: false,
            summary: "Could not identify the foreground browser tab.",
          };
        },
        button: async () => {
          events.push("mouse");
        },
      }),
    );
    expect(events).toEqual(["uia"]);
    expect(result.ok).toBe(false);
    expect(result.inputIssued).not.toBe(true);
    expect(result.verified).not.toBe(true);
  });

  test("an adapter throw after browser dispatch issues no second input", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Settings" },
      readyState(),
      fakeActuator({
        uiaAct: async () => {
          events.push("browser");
          throw new Error(
            "The browser may have received the input. Inspect the destination before retrying.",
          );
        },
        button: async () => {
          events.push("mouse");
        },
      }),
    );
    expect(events).toEqual(["browser"]);
    expect(result.ok).toBe(false);
    expect(result.verified).not.toBe(true);
    expect(result.inputIssued).toBe(true);
    expect(`${result.summary} ${result.error ?? ""}`).toMatch(/inspect|unknown|unconfirmed/i);
  });

  test("unsupported before issue may try one mouse alternative", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Settings" },
      readyState(),
      fakeActuator({
        uiaAct: async () => {
          events.push("uia");
          return { ok: false, used: "fallback", disposition: "unsupported", issued: false };
        },
        button: async () => {
          events.push("mouse");
        },
      }),
    );
    expect(events).toEqual(["uia", "uia", "mouse"]);
    expect(result.ok).toBe(true);
  });

  test("unknown after possible issue stops further writes", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Settings" },
      readyState(),
      fakeActuator({
        uiaAct: async () => {
          events.push("uia");
          return {
            ok: false,
            used: "unknown",
            disposition: "unknown",
            issued: true,
            summary: "The click may have landed.",
          };
        },
        button: async () => {
          events.push("mouse");
        },
      }),
    );
    expect(events).toEqual(["uia"]);
    expect(result.ok).toBe(false);
    expect(result.inputIssued).toBe(true);
  });

  test("default insert does not replace the field with SetValue", async () => {
    const patterns: string[] = [];
    const typed: string[] = [];
    await executeHostRequest(
      { action: "type", element: "Title", text: "hello" },
      readyState(),
      fakeActuator({
        elements: async () => [titleField],
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          rawElements: [titleField],
          frontWindow: "App",
        }),
        uiaAct: async (input) => {
          patterns.push(input.pattern);
          return { ok: true, used: "setvalue", disposition: "ok", issued: true };
        },
        typeText: async (text) => {
          typed.push(text);
        },
      }),
    );
    expect(patterns).toEqual([]);
    expect(typed).toEqual(["hello"]);
  });

  test("explicit replace may use SetValue", async () => {
    const patterns: string[] = [];
    await executeHostRequest(
      { action: "type", element: "Title", text: "hello", typeMode: "replace" },
      readyState(),
      fakeActuator({
        elements: async () => [titleField],
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          rawElements: [titleField],
          frontWindow: "App",
        }),
        uiaAct: async (input) => {
          patterns.push(input.pattern);
          return { ok: true, used: "setvalue", disposition: "ok", issued: true };
        },
      }),
    );
    expect(patterns).toEqual(["setvalue"]);
  });

  test("an unreadable pre-submit field issues no follow key", async () => {
    const keys: string[][] = [];
    const result = await executeHostRequest(
      { action: "type", text: "maps", submit: true },
      readyState(),
      fakeActuator({
        frontWindow: async () => "Search - Google Chrome",
        typeText: async () => undefined,
        key: async (tokens) => {
          keys.push(tokens);
        },
        readField: async () => null,
      }),
    );
    expect(keys).toEqual([]);
    expect(result.verified).not.toBe(true);
  });

  test("changed focus before submit issues no follow key", async () => {
    const keys: string[][] = [];
    let reads = 0;
    await executeHostRequest(
      { action: "type", element: "Title", text: "maps", submit: true },
      readyState(),
      fakeActuator({
        elements: async () => [titleField],
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          rawElements: [titleField],
          frontWindow: "App",
        }),
        typeText: async () => undefined,
        key: async (tokens) => {
          keys.push(tokens);
        },
        readField: async () => {
          reads += 1;
          return {
            id: "title",
            name: reads === 1 ? "Title" : "Other",
            value: reads === 1 ? "draft notes" : "maps",
            focused: reads === 1,
          };
        },
      }),
    );
    expect(keys).toEqual([]);
  });

  test("a pre-submit read without result evidence does not verify submission", async () => {
    let value = "";
    const result = await executeHostRequest(
      { action: "type", text: "maps", submit: true },
      readyState(),
      fakeActuator({
        frontWindow: async () => "Search - Google Chrome",
        typeText: async (text) => {
          value = text;
        },
        readField: async () => ({ id: "q", name: "Search", value, focused: true }),
        key: async () => {
          value = "";
        },
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          frontWindow: "Search - Google Chrome",
        }),
      }),
    );
    expect(result.verified).not.toBe(true);
  });

  test("an interrupted drag releases held input", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "drag", x: 10, y: 10, toX: 40, toY: 40 },
      readyState({ frame, hash: "before", mouseSpeed: "instant" }),
      fakeActuator({
        drag: async () => {
          events.push("drag");
          throw new Error("drag interrupted");
        },
        releaseInput: async () => {
          events.push("release");
        },
      }),
    );
    expect(events).toEqual(["drag", "release"]);
    expect(result.ok).toBe(false);
  });

  test("a physical key between two screenshots pauses before more input", async () => {
    let polls = 0;
    const clicks: string[] = [];
    const result = await executeHostRequest(
      {
        action: "batch",
        actions: [
          { action: "screenshot" },
          { action: "screenshot" },
          { action: "click", x: 8, y: 8 },
        ],
      },
      readyState({
        pollUser: () => {
          polls += 1;
          return polls > 1 ? "key" : null;
        },
      }),
      fakeActuator({
        button: async () => {
          clicks.push("mouse");
        },
      }),
    );
    expect(result.paused).toBe(true);
    expect(result.takeover).toBe("key");
    expect(clicks).toEqual([]);
  });

  test("denied approval issues no input", async () => {
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Send" },
      readyState({ confirmCategories: ["send_message"], approved: false }),
      fakeActuator({
        elements: async () => [{ ...settings, name: "Send", x: 200, y: 200 }],
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          rawElements: [{ ...settings, name: "Send", x: 200, y: 200 }],
          frontWindow: "App",
        }),
        button: async () => {
          events.push("mouse");
        },
      }),
    );
    expect(events).toEqual([]);
    expect(result.ok).toBe(false);
  });
});

describe("dispatch source contracts", () => {
  const here = dirname(fileURLToPath(import.meta.url));

  test("the executor pair stays byte-identical", () => {
    const tools = readFileSync(join(here, "host-computer.ts"), "utf8");
    const desktop = readFileSync(join(here, "../../desktop/src/host-computer.ts"), "utf8");
    expect(tools).toBe(desktop);
  });

  test("session adapter preserves CDP blocked and uncertain dispositions", () => {
    const session = readFileSync(join(here, "../../desktop/src/host-session.ts"), "utf8");
    expect(session).not.toMatch(/if \(cdp\?\.uncertain \|\| cdp\?\.blocked\) throw new Error/);
    expect(session).toContain("disposition");
  });

  test("scrollPane checks the target and records issue state", () => {
    const session = readFileSync(join(here, "../../desktop/src/host-session.ts"), "utf8");
    const start = session.indexOf("scrollPane:");
    expect(start).toBeGreaterThan(-1);
    const slice = session.slice(start, start + 400);
    expect(slice).toContain("checkTarget");
    expect(slice).toContain("issued");
  });

  test("unpaused results do not renew the takeover grace window", () => {
    const session = readFileSync(join(here, "../../desktop/src/host-session.ts"), "utf8");
    expect(session).not.toMatch(/else if \(!result\.paused\) extendGrace\(\)/);
  });
});
