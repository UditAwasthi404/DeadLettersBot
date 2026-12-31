import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  type HostActuator,
  type HostDisplay,
  type HostElement,
  type HostExecState,
  type HostFrame,
  type HostFrontIdentity,
  type HostMark,
  type HostScrollPane,
  createHostGeometryMemory,
  executeHostRequest,
  matchHostElement,
  parseHostRequest,
  resolveHostActionTarget,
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

function button(name: string, patch: Partial<HostElement> = {}): HostElement {
  return {
    name,
    role: "Button",
    scope: "window",
    x: 100,
    y: 80,
    w: 80,
    h: 24,
    enabled: true,
    windowTitle: "Notes",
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
      frontWindow: "Notes",
    }),
    pointer: async () => ({ x: 40, y: 40, dipX: 40, dipY: 40 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [{ id: "1", title: "Notes", app: "notes" }],
    frontWindow: async () => "Notes",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    wait: async () => undefined,
    ...patch,
  };
}

describe("strict action resolver", () => {
  test("fuzzy matching remains available for suggestions", () => {
    expect(matchHostElement([button("Settings panel")], "Settings")?.name).toBe("Settings panel");
  });

  test("actions require an exact enabled name", () => {
    expect(resolveHostActionTarget([button("Settings panel")], "Settings").ok).toBe(false);
    expect(resolveHostActionTarget([button("Settings", { enabled: false })], "Settings")).toEqual({
      ok: false,
      reason: "disabled",
    });
    expect(resolveHostActionTarget([button("Settings")], "Settings")).toMatchObject({
      ok: true,
      element: { name: "Settings" },
    });
  });

  test("duplicate exact names are ambiguous even outside a shortlist", () => {
    const elements = [
      button("Settings", { x: 10 }),
      ...Array.from({ length: 40 }, (_, index) => button(`Other ${index}`, { y: 120 + index })),
      button("Settings", { x: 400 }),
    ];
    expect(resolveHostActionTarget(elements, "Settings")).toEqual({
      ok: false,
      reason: "ambiguous",
    });
  });
});

describe("action grounding and verification", () => {
  test("a partial label does not click a similarly named control", async () => {
    let clicks = 0;
    const result = await executeHostRequest(
      { action: "click", element: "Set" },
      readyState(),
      fakeActuator({
        elements: async () => [button("Settings")],
        button: async () => {
          clicks += 1;
        },
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          frontWindow: "Notes",
          rawElements: [button("Settings")],
        }),
      }),
    );
    expect(clicks).toBe(0);
    expect(result.ok).toBe(false);
  });

  test("duplicate labels outside the first ranked hits issue no click", async () => {
    let clicks = 0;
    const elements = [
      button("Save", { x: 20 }),
      ...Array.from({ length: 36 }, (_, index) => button(`Field ${index}`, { y: 140 })),
      button("Save", { x: 500 }),
    ];
    const result = await executeHostRequest(
      { action: "click", element: "Save" },
      readyState(),
      fakeActuator({
        elements: async () => elements,
        button: async () => {
          clicks += 1;
        },
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          frontWindow: "Notes",
          rawElements: elements,
        }),
      }),
    );
    expect(clicks).toBe(0);
    expect(result.verified).not.toBe(true);
  });

  test("a blink-only pixel change does not verify a click", async () => {
    let clicks = 0;
    const result = await executeHostRequest(
      { action: "click", element: "Open" },
      readyState(),
      fakeActuator({
        elements: async () => [button("Open")],
        button: async () => {
          clicks += 1;
        },
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: clicks ? "blink" : "before",
          frontWindow: "Notes",
          rawElements: [button("Open")],
          screenText: "Open",
        }),
      }),
    );
    expect(clicks).toBe(1);
    expect(result.verified).not.toBe(true);
  });

  test("a failed post-read cannot verify an issued click", async () => {
    let clicks = 0;
    let captures = 0;
    const result = await executeHostRequest(
      { action: "click", element: "Open" },
      readyState(),
      fakeActuator({
        elements: async () => [button("Open")],
        button: async () => {
          clicks += 1;
        },
        capture: async () => {
          captures += 1;
          if (captures > 1) throw new Error("post-read failed");
          return {
            jpegBase64: "jpeg",
            width: 1280,
            height: 720,
            hash: "before",
            frontWindow: "Notes",
            rawElements: [button("Open")],
          };
        },
      }),
    );
    expect(clicks).toBe(1);
    expect(result.verified).not.toBe(true);
  });

  test("an unchanged browser scroll does not send PageDown", async () => {
    const keys: string[][] = [];
    let scrolls = 0;
    const result = await executeHostRequest(
      { action: "scroll", direction: "down", x: 400, y: 300 },
      readyState(),
      fakeActuator({
        frontWindow: async () => "Inbox - Microsoft Edge",
        scroll: async () => {
          scrolls += 1;
        },
        key: async (tokens) => {
          keys.push(tokens);
        },
        capture: async () => ({
          jpegBase64: "jpeg",
          width: 1280,
          height: 720,
          hash: "before",
          frontWindow: "Inbox - Microsoft Edge",
          screenText: "Inbox",
        }),
      }),
    );
    expect(scrolls).toBe(1);
    expect(keys).toEqual([]);
    expect(result.verified).not.toBe(true);
  });

  test("delayed paint after one wheel does not send another input", async () => {
    let scrolls = 0;
    const keys: string[][] = [];
    let captures = 0;
    await executeHostRequest(
      { action: "scroll", direction: "down", x: 400, y: 300 },
      readyState(),
      fakeActuator({
        frontWindow: async () => "Inbox - Microsoft Edge",
        scroll: async () => {
          scrolls += 1;
        },
        key: async (tokens) => {
          keys.push(tokens);
        },
        wait: async () => undefined,
        capture: async () => {
          captures += 1;
          return {
            jpegBase64: "jpeg",
            width: 1280,
            height: 720,
            hash: captures > 2 ? "after" : "before",
            frontWindow: "Inbox - Microsoft Edge",
            screenText: captures > 2 ? "Later" : "Inbox",
          };
        },
      }),
    );
    expect(scrolls).toBe(1);
    expect(keys).toEqual([]);
  });
});

describe("native name lookup", () => {
  test("FindNamed rejects partial names and unrelated hits", () => {
    const source = readFileSync(new URL("../../desktop/src/host-driver.ts", import.meta.url), "utf8");
    const start = source.indexOf("static AutomationElement FindNamed");
    const end = source.indexOf("public static string Act", start);
    const body = source.slice(start, end);
    expect(body).not.toContain("IndexOf(wanted, StringComparison.OrdinalIgnoreCase)");
    expect(body).toContain("n == wanted");
    expect(body).not.toMatch(/return hit;\s*}\s*$/);
  });
});

/** A tiny independent desktop: clicks land on whichever control is under the pointer. */
function world(initial: HostElement[], react: (w: World, hit: HostElement | null) => void = () => {}) {
  const w: World = {
    elements: initial,
    front: "Notes",
    identity: { title: "Notes", token: "w1", document: "d1", pid: 10, app: "notes" },
    text: "",
    hash: "before",
    clicks: [],
    wheels: 0,
    keys: [],
    moves: 0,
    displays: [display],
    point: { x: 0, y: 0 },
  };
  const host = fakeActuator({
    elements: async () => w.elements.map((item) => ({ ...item })),
    frontWindow: async () => w.front,
    frontIdentity: async () => ({ ...w.identity, title: w.front }),
    displays: () => w.displays,
    move: async (path) => {
      w.moves += 1;
      const end = path[path.length - 1];
      if (end) w.point = { x: end.x, y: end.y };
    },
    button: async () => {
      const hit =
        w.elements.find(
          (item) =>
            w.point.x >= item.x &&
            w.point.x <= item.x + item.w &&
            w.point.y >= item.y &&
            w.point.y <= item.y + item.h,
        ) ?? null;
      w.clicks.push(hit ? { ...hit } : null);
      react(w, hit);
    },
    scroll: async () => {
      w.wheels += 1;
      react(w, null);
    },
    key: async (tokens) => {
      w.keys.push(tokens.join("+"));
      react(w, null);
    },
    capture: async () => ({
      jpegBase64: "jpeg",
      width: 1280,
      height: 720,
      hash: w.hash,
      frontWindow: w.front,
      identity: { ...w.identity, title: w.front },
      rawElements: w.elements.map((item) => ({ ...item })),
      screenText: w.text,
      sources: { uia: "complete", mask: "complete" },
    }),
  });
  return { w, host };
}

interface World {
  elements: HostElement[];
  front: string;
  identity: HostFrontIdentity;
  text: string;
  hash: string;
  clicks: Array<HostElement | null>;
  wheels: number;
  keys: string[];
  moves: number;
  displays: HostDisplay[];
  point: { x: number; y: number };
}

function markFor(id: number, item: HostElement, patch: Partial<HostMark> = {}): HostMark {
  return {
    id,
    name: item.name,
    source: "uia",
    role: item.role,
    x: item.x + item.w / 2,
    y: item.y + item.h / 2,
    ...patch,
  };
}

function seen(patch: Partial<HostExecState> = {}, text = ""): HostExecState {
  return readyState({
    observed: {
      current: {
        identity: { title: "Notes", token: "w1", document: "d1", pid: 10, app: "notes" },
        front: "Notes",
        screenText: text,
      },
    },
    ...patch,
  });
}

describe("resolver details", () => {
  test("symbol-only names match literally", () => {
    expect(resolveHostActionTarget([button("+"), button("-", { x: 300 })], "+")).toMatchObject({
      ok: true,
      element: { name: "+" },
    });
  });

  test("a nested copy of the same control is one target", () => {
    const outer = button("Inbox", { role: "ListItem", w: 200, h: 40 });
    const inner = button("Inbox", { role: "Hyperlink", x: 110, y: 88 });
    expect(resolveHostActionTarget([outer, inner], "Inbox").ok).toBe(true);
  });

  test("the window wins over the taskbar and typing prefers a field", () => {
    const tray = button("Search", { scope: "taskbar", y: 690 });
    const field = button("Search", { role: "Edit" });
    const go = button("Search", { x: 400 });
    expect(resolveHostActionTarget([tray, field], "Search")).toMatchObject({
      element: { scope: "window" },
    });
    expect(resolveHostActionTarget([go, field], "Search", { action: "type" })).toMatchObject({
      element: { role: "Edit" },
    });
  });

  test("a taskbar status suffix is accepted", () => {
    const tray = button("Notepad - 1 running window", { scope: "taskbar" });
    expect(resolveHostActionTarget([tray], "Notepad").ok).toBe(true);
  });

  test("an unsupported scroll direction is declined", () => {
    expect(parseHostRequest({ action: "scroll", direction: "sideways" }).ok).toBe(false);
    expect(parseHostRequest({ action: "scroll", direction: "left" })).toEqual({
      ok: true,
      request: { action: "scroll", direction: "left" },
    });
  });
});

describe("target binding", () => {
  test("a moved unique button is clicked where it is now", async () => {
    const was = button("Apply");
    const now = button("Apply", { x: 500, y: 300 });
    const { w, host } = world([now]);
    await executeHostRequest(
      { action: "click", mark: 1, element: "Apply" },
      seen({ marks: { list: [markFor(1, was)] } }),
      host,
    );
    expect(w.clicks.map((hit) => hit?.x)).toEqual([500]);
  });

  test("disabled controls are refused by name and by mark", async () => {
    const off = button("Apply", { enabled: false });
    const { w, host } = world([off]);
    const byName = await executeHostRequest({ action: "click", element: "Apply" }, seen(), host);
    const byMark = await executeHostRequest(
      { action: "click", mark: 1, element: "Apply" },
      seen({ marks: { list: [markFor(1, off)] } }),
      host,
    );
    expect(w.clicks).toEqual([]);
    expect(byName.error).toContain("disabled");
    expect(byMark.error).toContain("disabled");
    expect(byName.telemetry?.reason).toBe("target_disabled");
  });

  test("a bound duplicate needs distinguishing row context and must stay in place", async () => {
    const a = button("Edit", { x: 500, y: 100 });
    const b = button("Edit", { x: 500, y: 200 });
    const bare = world([a, b]);
    const refused = await executeHostRequest(
      { action: "click", mark: 2, element: "Edit" },
      seen({ marks: { list: [markFor(1, a), markFor(2, b)] } }),
      bare.host,
    );
    expect(bare.w.clicks).toEqual([]);
    expect(refused.telemetry?.reason).toBe("target_ambiguous");

    const rows = [
      button("Alice", { role: "ListItem", x: 100, y: 100 }),
      a,
      button("Bob", { role: "ListItem", x: 100, y: 200 }),
      b,
    ];
    const good = world(rows);
    await executeHostRequest(
      { action: "click", mark: 2, element: "Edit" },
      seen({ marks: { list: [markFor(1, a), markFor(2, b)] } }),
      good.host,
    );
    expect(good.w.clicks.map((hit) => hit?.y)).toEqual([200]);

    const shifted = world(rows.map((row) => ({ ...row, y: row.y + 50 })));
    await executeHostRequest(
      { action: "click", mark: 2, element: "Edit" },
      seen({ marks: { list: [markFor(1, a), markFor(2, b)] } }),
      shifted.host,
    );
    expect(shifted.w.clicks).toEqual([]);
  });

  test("a truncated listing is requeried before acting", async () => {
    const one = button("Apply");
    const twin = button("Apply", { y: 400 });
    const { w, host } = world([one]);
    const result = await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      elementsTruncated: () => true,
      findElements: async () => ({ elements: [one, twin], complete: true }),
    });
    expect(w.clicks).toEqual([]);
    expect(result.ok).toBe(false);
    const unsure = await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      elementsTruncated: () => true,
      findElements: async () => ({ elements: [one], complete: false }),
    });
    expect(w.clicks).toEqual([]);
    expect(unsure.ok).toBe(false);
    await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      elementsTruncated: () => true,
      findElements: async () => ({ elements: [one], complete: true }),
    });
    expect(w.clicks).toHaveLength(1);
  });

  test("another window with the same title or a switched tab gets no input", async () => {
    for (const change of [{ token: "w2" }, { document: "d2" }]) {
      const { w, host } = world([button("Apply")]);
      w.identity = { ...w.identity, ...change };
      const result = await executeHostRequest({ action: "click", element: "Apply" }, seen(), host);
      expect(w.clicks).toEqual([]);
      expect(result.stale).toBe(true);
    }
  });

  test("a point covered by a different window of the same process is refused", async () => {
    const { w, host } = world([button("Apply", { pid: 10 })]);
    const result = await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      windowAt: async () => ({ pid: 10, title: "Notes", app: "notes", token: "w9" }),
    });
    expect(w.clicks).toEqual([]);
    expect(result.ok).toBe(false);
  });

  test("a DPI change since the observation refuses coordinate input", async () => {
    const { w, host } = world([button("Apply")]);
    w.displays = [{ ...display, scaleFactor: 1.5 }];
    const result = await executeHostRequest({ action: "click", x: 140, y: 92 }, seen(), host);
    expect(w.clicks).toEqual([]);
    expect(result.stale).toBe(true);
  });

  test("coordinates from a cropped observation are refused", async () => {
    const { w, host } = world([button("Apply")]);
    const state = seen();
    if (state.observed?.current) state.observed.current.cropped = true;
    const result = await executeHostRequest({ action: "click", x: 140, y: 92 }, state, host);
    expect(w.clicks).toEqual([]);
    expect(result.ok).toBe(false);
  });

  test("a cropped screenshot says it is partial", async () => {
    const { host } = world([button("Apply")]);
    const capture = host.capture;
    host.capture = async (d) => ({ ...(await capture(d)), hash: "crop", cropped: true });
    const result = await executeHostRequest({ action: "screenshot", mark: 1, element: "Apply" }, seen(), host);
    expect(result.ok).toBe(true);
    expect(result.image).toBeDefined();
    expect(result.summary).toMatch(/only part of display/i);
    expect(result.effect).toMatchObject({ proof: "region_read", complete: false });
  });

  test("a duplicate password field still gates risk", async () => {
    const fields = [
      button("Code", { role: "Edit" }),
      button("Code", { role: "Edit", y: 300, isPassword: true }),
    ];
    const { host } = world(fields);
    const result = await executeHostRequest(
      { action: "type", element: "Code", text: "1234" },
      seen({ confirmCategories: ["password"] }),
      host,
    );
    expect(result.needsConfirmation).toBe(true);
  });
});

describe("effect proof", () => {
  const click = (element: string) => ({ action: "click", element });

  test("a display unplugged after input leaves the effect unknown", async () => {
    const { w, host } = world([button("Settings")], (now) => {
      now.front = "Settings";
      now.displays = [];
    });
    const result = await executeHostRequest(click("Settings"), seen(), host);
    expect(w.clicks).toHaveLength(1);
    expect(result.verified).toBe(false);
    expect(result.effect).toMatchObject({ status: "unknown", proof: "post_read_failed" });
    expect(result.inputIssued).toBe(true);
  });

  test("opening Settings needs the Settings destination", async () => {
    const good = world([button("Settings")], (now) => {
      now.front = "Settings";
      now.identity = { ...now.identity, token: "w2" };
      now.elements = [button("General"), button("Privacy", { y: 200 })];
    });
    const ok = await executeHostRequest(click("Settings"), seen(), good.host);
    expect(good.w.front).toBe("Settings");
    expect(ok.verified).toBe(true);
    expect(ok.effect).toMatchObject({ kind: "navigation", status: "verified", complete: true });

    const bad = world([button("Settings")], (now) => {
      now.front = "Calendar";
      now.identity = { ...now.identity, token: "w3" };
      now.elements = [button("Today")];
    });
    const wrong = await executeHostRequest(click("Settings"), seen(), bad.host);
    expect(wrong.verified).toBe(false);
    expect(wrong.effect?.status).toBe("unexpected");
  });

  test("a tab switch is proven by selection", async () => {
    const tab = (name: string, x: number, selected: boolean) =>
      button(name, { role: "TabItem", x, selected });
    const { w, host } = world([tab("One", 0, true), tab("Two", 200, false)], (now) => {
      now.elements = [tab("One", 0, false), tab("Two", 200, true)];
      now.identity = { ...now.identity, document: "d2" };
    });
    const result = await executeHostRequest(click("Two"), seen(), host);
    expect(w.elements[1]?.selected).toBe(true);
    expect(result.verified).toBe(true);
    expect(result.unchanged).toBeUndefined();
    expect(result.effect?.proof).toBe("selected");
  });

  test("an unrelated control change does not verify a click", async () => {
    const clock = (t: string) => button(t, { role: "Text", x: 900, y: 600 });
    const { host } = world([button("Apply"), clock("Clock 10:00")], (now) => {
      now.elements = [button("Apply"), clock("Clock 10:01")];
      now.hash = "after";
    });
    expect((await executeHostRequest(click("Apply"), seen(), host)).verified).toBe(false);
  });

  test("common effects: menus, closing, checkboxes and context menus", async () => {
    const menu = world([button("File", { role: "MenuItem" })], (now) => {
      now.elements = [...now.elements, button("New", { role: "MenuItem", y: 120 })];
    });
    expect((await executeHostRequest(click("File"), seen(), menu.host)).verified).toBe(true);

    const close = world([button("Cancel")], (now) => {
      now.front = "Editor";
      now.identity = { ...now.identity, token: "w0" };
      now.elements = [button("Body")];
    });
    expect((await executeHostRequest(click("Cancel"), seen(), close.host)).verified).toBe(true);

    const box = button("Wrap", { role: "CheckBox", toggleState: "Off" });
    const toggle = world([box], (now) => {
      now.elements = [{ ...box, toggleState: "On" }];
    });
    expect((await executeHostRequest(click("Wrap"), seen(), toggle.host)).effect).toMatchObject({
      kind: "toggle",
      status: "verified",
    });

    const context = world([button("Report", { role: "ListItem" })], (now) => {
      now.elements = [...now.elements, button("Rename", { role: "MenuItem", y: 120 })];
    });
    const opened = await executeHostRequest(
      { action: "right_click", element: "Report" },
      seen(),
      context.host,
    );
    expect(opened.verified).toBe(true);
  });

  test("launch needs the resolved app in front", async () => {
    const spawned = world([]);
    const none = await executeHostRequest({ action: "launch", target: "Notepad" }, seen(), spawned.host);
    expect(none.verified).toBe(false);

    const { w, host } = world([]);
    const ok = await executeHostRequest({ action: "launch", target: "Calculator" }, seen(), {
      ...host,
      launchApp: async () => {
        w.front = "Calculator";
        w.identity = { title: "Calculator", token: "w5", pid: 50, app: "CalculatorApp" };
        return "opened (Calculator)";
      },
      launchedApp: () => ({ app: "CalculatorApp", pid: 50, token: "w5" }),
    });
    expect(ok.verified).toBe(true);
    expect(ok.effect).toMatchObject({ kind: "launch", proof: "app_identity" });
  });

  test("focus on a same-title window needs the right process", async () => {
    const { host } = world([]);
    const result = await executeHostRequest({ action: "focus", windowId: "20" }, seen(), {
      ...host,
      windows: async () => [
        { id: "10", title: "Notes", app: "notes" },
        { id: "20", title: "Notes", app: "notes" },
      ],
    });
    expect(result.verified).toBe(false);
  });

  test("a result line that was already visible does not prove submission", async () => {
    let value = "";
    const { w, host } = world([], () => {
      value = "";
    });
    w.text = "Search results for cats";
    const result = await executeHostRequest(
      { action: "type", text: "maps", submit: true },
      seen({}, w.text),
      {
        ...host,
        typeText: async (text) => {
          value = text;
        },
        readField: async () => ({ id: "q", name: "Search", value, focused: true }),
      },
    );
    expect(w.keys).toEqual(["enter"]);
    expect(result.verified).toBe(false);
    expect(result.effect?.kind).toBe("submit");
  });

  test("keys are proven by their expected effect", async () => {
    const { host } = world([button("Body")], (now) => {
      now.elements = [...now.elements, button("Find", { role: "Edit", y: 20, focused: true })];
    });
    expect((await executeHostRequest({ action: "key", key: "ctrl+f" }, seen(), host)).verified).toBe(
      true,
    );
    const idle = world([button("Body")], (now) => {
      now.hash = "blink";
    });
    expect(
      (await executeHostRequest({ action: "key", key: "ctrl+f" }, seen(), idle.host)).verified,
    ).toBe(false);
  });
});

describe("scroll proof", () => {
  const pane = (verticalPercent: number): HostScrollPane => ({
    id: "p",
    name: "Feed",
    role: "List",
    x: 0,
    y: 0,
    w: 1280,
    h: 720,
    verticalPercent,
    verticalViewSize: 20,
  });
  const down = { action: "scroll", direction: "down" };

  test("pane offset in the requested direction verifies", async () => {
    const { w, host } = world([]);
    const result = await executeHostRequest(down, seen(), {
      ...host,
      scrollPanes: async () => [pane(w.wheels ? 20 : 10)],
    });
    expect(w.wheels).toBe(1);
    expect(result.effect).toMatchObject({ kind: "scroll", status: "verified", proof: "pane_offset" });
  });

  test("movement the wrong way is unexpected", async () => {
    const { w, host } = world([]);
    const result = await executeHostRequest(down, seen(), {
      ...host,
      scrollPanes: async () => [pane(w.wheels ? 5 : 10)],
    });
    expect(result.effect?.status).toBe("unexpected");
  });

  test("a known end is a reported boundary", async () => {
    const { host } = world([]);
    const result = await executeHostRequest(down, seen(), {
      ...host,
      scrollPanes: async () => [pane(100)],
    });
    expect(result.verified).toBe(false);
    expect(result.effect).toMatchObject({ status: "none", proof: "boundary" });
    expect(result.summary).toContain("end");
  });

  test("delayed paint is observed without another input", async () => {
    const { w, host } = world([]);
    let reads = 0;
    const result = await executeHostRequest(down, seen(), {
      ...host,
      scrollPanes: async () => [pane(w.wheels && (reads += 1) > 2 ? 30 : 10)],
    });
    expect(w.wheels).toBe(1);
    expect(w.keys).toEqual([]);
    expect(result.verified).toBe(true);
  });

  test("shifted row anchors verify without a native pane", async () => {
    const rows = (shift: number) =>
      ["Alpha", "Beta", "Gamma"].map((name, i) =>
        button(name, { role: "ListItem", x: 600, y: 300 + i * 100 - shift }),
      );
    const { host } = world(rows(0), (now) => {
      now.elements = rows(120);
    });
    const result = await executeHostRequest(down, seen(), host);
    expect(result.effect).toMatchObject({ status: "verified", proof: "anchor_shift" });
  });

  test("a document change during scroll is not a scroll", async () => {
    const { w, host } = world([], (now) => {
      now.identity = { ...now.identity, document: "d2" };
    });
    const result = await executeHostRequest(down, seen(), {
      ...host,
      scrollPanes: async () => [pane(w.wheels ? 20 : 10)],
    });
    expect(result.verified).toBe(false);
  });
});

describe("telemetry and evidence", () => {
  test("records the mechanism that ran and each attempt", async () => {
    const { w, host } = world([button("Apply")]);
    const native = await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      uiaAct: async () => ({ ok: true, used: "invoke", disposition: "ok", backend: "cdp" }),
    });
    expect(w.moves).toBe(0);
    expect(w.clicks).toEqual([]);
    expect(native.telemetry).toMatchObject({ version: 2, mechanism: "cdp" });
    expect(native.grounding).toBe("cdp");
    for (const stage of ["preflight", "input", "settle", "post_read"] as const) {
      expect(typeof native.telemetry?.stages[stage]).toBe("number");
    }
    const fallback = await executeHostRequest({ action: "click", element: "Apply" }, seen(), {
      ...host,
      uiaAct: async () => ({ ok: false, used: "none", disposition: "unsupported", backend: "uia" }),
    });
    expect(w.clicks).toHaveLength(1);
    expect(fallback.telemetry?.mechanism).toBe("pointer");
    expect(fallback.telemetry?.attempts).toEqual([
      { mechanism: "uia", outcome: "unsupported" },
      { mechanism: "pointer", outcome: "issued" },
    ]);
  });

  test("early exits carry telemetry", async () => {
    const result = await executeHostRequest({ action: "nope" }, readyState(), fakeActuator());
    expect(result.telemetry).toMatchObject({ version: 2, mechanism: "none" });
    expect(result.telemetry?.reason).toMatch(/^[a-z0-9_.:-]{1,64}$/);
  });

  test("omitted pixels are marked and no stale marks survive", async () => {
    const marks = { list: [{ id: 1, name: "Old", source: "ocr", x: 5, y: 5 }] };
    const state = readyState({ marks, observed: { current: null } });
    const result = await executeHostRequest(
      { action: "screenshot" },
      state,
      fakeActuator({
        capture: async () => ({
          jpegBase64: "",
          width: 1280,
          height: 720,
          hash: "",
          frontWindow: "Notes",
          pixels: "omitted",
          sources: { uia: "complete", ocr: "skipped" },
        }),
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.image).toBeUndefined();
    expect(result).toMatchObject({ pixelEvidence: "omitted", imageOmitted: true, frontWindow: "Notes" });
    expect(result.sources).toEqual({ uia: "complete", ocr: "skipped" });
    expect(marks.list).toEqual([]);
    expect(state.observed?.current?.front).toBe("Notes");
  });

  test("withheld pixels carry no text or marks", async () => {
    const result = await executeHostRequest(
      { action: "screenshot" },
      readyState({ marks: { list: [] } }),
      fakeActuator({
        capture: async () => ({
          jpegBase64: "",
          width: 1280,
          height: 720,
          hash: "",
          pixels: "withheld",
          screenText: "secret",
          marks: [{ id: 1, name: "secret", source: "ocr", x: 5, y: 5 }],
        }),
      }),
    );
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(result.image).toBeUndefined();
  });

  test("geometry samples use one batched read and none for a title", async () => {
    let single = 0;
    let batched = 0;
    const host = fakeActuator({
      windowAt: async () => {
        single += 1;
        return null;
      },
      windowsAt: async (points) => {
        batched += 1;
        return points.map(() => ({
          pid: 3,
          title: "Notes",
          app: "notes",
          bounds: { x: 0, y: 0, w: 1280, h: 720 },
        }));
      },
    });
    const geometry = createHostGeometryMemory();
    await executeHostRequest({ action: "screenshot" }, readyState({ geometry }), host);
    expect([single, batched]).toEqual([0, 1]);
    expect(geometry.windows).toHaveLength(1);
    await executeHostRequest(
      { action: "screenshot" },
      readyState({ geometry, evidence: { purpose: "title", required: [], attachment: false } }),
      host,
    );
    expect([single, batched]).toEqual([0, 1]);
  });
});
