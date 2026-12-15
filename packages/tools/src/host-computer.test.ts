import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type HostActuator,
  type HostDisplay,
  type HostExecState,
  type HostFrame,
  assertSingleMaster,
  classifyHostControl,
  classifyHostRisk,
  detectUserClick,
  detectUserKey,
  detectUserMouse,
  hostPauseFollowup,
  shouldAutoResumeHostPause,
  dipToPhysical,
  downscaleSize,
  executeHostRequest,
  filterCatalogForHostMaster,
  frameSample,
  gateHostAction,
  hostControlAllowed,
  hostControlRedisValue,
  hostControlRefusal,
  initialKillSwitch,
  isVmDesktopSubstitute,
  modelPointToPointer,
  mouseTrail,
  nextMasterFlags,
  parseHostControlReport,
  reduceKillSwitch,
  resolveHostSurface,
  routeComputerSurface,
  shouldAttachCapture,
} from "./host-computer.ts";
import { HOST_COMPUTER_PARAMETERS } from "./host-schema.ts";

const primary: HostDisplay = {
  id: "primary",
  index: 0,
  primary: true,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1.5,
  physicalX: 0,
  physicalY: 0,
};

const secondary: HostDisplay = {
  id: "secondary",
  index: 1,
  primary: false,
  dipX: 1280,
  dipY: 0,
  dipWidth: 1920,
  dipHeight: 1080,
  scaleFactor: 1,
  physicalX: 1920,
  physicalY: 0,
};

function frameFor(display: HostDisplay, imageWidth: number, imageHeight: number): HostFrame {
  return {
    displayId: display.id,
    displayIndex: display.index,
    imageWidth,
    imageHeight,
    dipX: display.dipX,
    dipY: display.dipY,
    dipWidth: display.dipWidth,
    dipHeight: display.dipHeight,
    scaleFactor: display.scaleFactor,
    physicalX: display.physicalX,
    physicalY: display.physicalY,
  };
}

describe("host coordinate mapping", () => {
  test("downscales the long edge and keeps the aspect ratio", () => {
    expect(downscaleSize(3000, 2000)).toEqual({ width: 1280, height: 853, scale: 1280 / 3000 });
    expect(downscaleSize(800, 600)).toEqual({ width: 800, height: 600, scale: 1 });
  });

  test("maps a primary-monitor point through DIP and Windows physical pixels", () => {
    const frame = frameFor(primary, 1280, 720);
    const point = modelPointToPointer(640, 360, frame, "physical");
    expect(point.dipX).toBeCloseTo(640);
    expect(point.dipY).toBeCloseTo(360);
    expect(point).toMatchObject({ x: 960, y: 540 });
  });

  test("uses the display's physical origin when DPI differs across monitors", () => {
    const frame = frameFor(secondary, 960, 540);
    const point = modelPointToPointer(480, 270, frame, "physical");
    expect(point.dipX).toBeCloseTo(2240);
    expect(point.dipY).toBeCloseTo(540);
    expect(point).toMatchObject({ x: 2880, y: 540 });
    expect(dipToPhysical(point.dipX, point.dipY, secondary)).toEqual({ x: 2880, y: 540 });
    const wrong = Math.round(secondary.dipX * secondary.scaleFactor + 960);
    expect(wrong).not.toBe(2880);
  });

  test("clamps a point that falls outside the screenshot", () => {
    const frame = frameFor(primary, 100, 100);
    const point = modelPointToPointer(-20, 500, frame, "dip");
    expect(point.x).toBe(0);
    expect(point.y).toBe(719);
  });

  test("drops an unchanged screenshot and keeps one after a real change", () => {
    expect(
      shouldAttachCapture({ reason: "explicit", previousHash: "abc", nextHash: "abc" }),
    ).toEqual({ attach: false, unchanged: true });
    expect(
      shouldAttachCapture({ reason: "after-action", previousHash: "abc", nextHash: "def" }),
    ).toEqual({ attach: true, unchanged: false });
  });

  test("hashes sample bytes stably", () => {
    expect(frameSample(new Uint8Array([1, 2, 3, 4]))).toBe(
      frameSample(new Uint8Array([1, 2, 3, 4])),
    );
    expect(frameSample(new Uint8Array([1, 2, 3, 4]))).not.toBe(
      frameSample(new Uint8Array([9, 2, 3, 4])),
    );
  });
});

describe("single master", () => {
  const bots = [
    { id: "a", hostMaster: false },
    { id: "b", hostMaster: true },
    { id: "c", hostMaster: false },
  ];

  test("designating a bot clears every other bot", () => {
    const next = nextMasterFlags(bots, "c", true);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.bots.map((bot) => bot.hostMaster)).toEqual([false, false, true]);
    expect(assertSingleMaster(next.bots)).toBe(true);
  });

  test("clearing the master leaves the others untouched", () => {
    const next = nextMasterFlags(bots, "b", false);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    expect(next.bots.map((bot) => bot.hostMaster)).toEqual([false, false, false]);
  });

  test("rejects an unknown bot and refuses two masters", () => {
    expect(nextMasterFlags(bots, "missing", true)).toEqual({ ok: false, error: "bot not found" });
    expect(assertSingleMaster([{ hostMaster: true }, { hostMaster: true }])).toBe(false);
  });

  test("hides host tools unless this bot is the ready master", () => {
    const catalog = [{ name: "Computer" }, { name: "HostComputer" }, { name: "ReadFile" }];
    expect(filterCatalogForHostMaster(catalog, false).map((tool) => tool.name)).toEqual([
      "Computer",
      "ReadFile",
    ]);
    expect(filterCatalogForHostMaster(catalog, true)).toHaveLength(3);
  });
});

describe("host control reaches the catalog", () => {
  const now = 1_700_000_000_000;
  const fresh = {
    enabled: true,
    masterBotId: null as string | null,
    machineId: "machine-1",
    updatedAt: now,
    helper: "running" as const,
    helperError: "",
  };

  test("a master with a fresh opt-in is ready even when the desktop did not echo the bot id", () => {
    const blocker = classifyHostControl({
      role: "main",
      hostMaster: true,
      report: fresh,
      now,
    });
    expect(blocker).toBe("ready");
    const catalog = [{ name: "Computer" }, { name: "HostComputer" }];
    expect(
      filterCatalogForHostMaster(catalog, blocker === "ready").map((tool) => tool.name),
    ).toContain("HostComputer");
  });

  test("a stale or missing desktop report is not opted in and drops HostComputer", () => {
    expect(
      classifyHostControl({
        role: "main",
        hostMaster: true,
        report: { ...fresh, updatedAt: now - 121_000 },
        now,
      }),
    ).toBe("desktop_offline");
    expect(classifyHostControl({ role: "main", hostMaster: true, report: null, now })).toBe(
      "desktop_offline",
    );
    expect(
      classifyHostControl({
        role: "main",
        hostMaster: true,
        report: { ...fresh, enabled: false },
        now,
      }),
    ).toBe("not_opted_in");
    expect(classifyHostControl({ role: "main", hostMaster: false, report: fresh, now })).toBe(
      "not_master",
    );
    expect(
      classifyHostControl({
        role: "main",
        hostMaster: true,
        report: { ...fresh, helper: "failed", helperError: "Add-Type failed" },
        now,
      }),
    ).toBe("helper_failed");
    expect(
      filterCatalogForHostMaster([{ name: "HostComputer" }, { name: "Computer" }], false).map(
        (tool) => tool.name,
      ),
    ).toEqual(["Computer"]);
  });

  test("an invalid master id does not discard the opt-in", () => {
    const saved = hostControlRedisValue({
      enabled: true,
      masterBotId: "stale-bot",
      masterIsValid: false,
      machineId: "machine-1",
      helper: "running",
      now,
    });
    expect(saved.report.enabled).toBe(true);
    expect(saved.report.masterBotId).toBeNull();
    expect(saved.detail).toMatch(/not the master/);
    const parsed = parseHostControlReport(JSON.stringify(saved.report));
    expect(classifyHostControl({ role: "main", hostMaster: true, report: parsed, now })).toBe(
      "ready",
    );
  });

  test("each missing requirement names itself and forbids the VM and the shell", () => {
    for (const blocker of [
      "not_master",
      "not_opted_in",
      "desktop_offline",
      "helper_failed",
    ] as const) {
      const text = hostControlRefusal({ blocker, helperError: "Add-Type failed" });
      expect(text).toMatch(/HostComputer is not available|helper failed/i);
      expect(text).toMatch(/RequestLocalExec/);
      expect(text).toMatch(/Computer/);
      expect(text).not.toMatch(/use RequestLocalExec/i);
    }
    expect(hostControlRefusal({ blocker: "not_master" })).toMatch(/not the master/i);
    expect(hostControlRefusal({ blocker: "not_opted_in" })).toMatch(/Control this computer/i);
    expect(hostControlRefusal({ blocker: "desktop_offline" })).toMatch(/not connected/i);
    expect(
      hostControlRefusal({ blocker: "helper_failed", helperError: "Add-Type failed" }),
    ).toMatch(/Add-Type failed/);
  });

  test("Notepad on this PC is a host task, and an explicit VM choice is not", () => {
    expect(resolveHostSurface("Open Notepad and save the file to my Desktop", null)).toBe("host");
    expect(resolveHostSurface("Open Notepad", "vm")).toBe("neither");
    expect(resolveHostSurface("what is 2+2?", null)).toBe("neither");
    expect(
      resolveHostSurface("check the news in the browser and save it to my desktop", null),
    ).toBe("split");
    expect(isVmDesktopSubstitute("RequestLocalExec")).toBe(true);
    expect(isVmDesktopSubstitute("HostComputer")).toBe(false);
    expect(isVmDesktopSubstitute("SendToUser")).toBe(false);
  });
});

describe("confirmation gating", () => {
  test("confirms passwords, deletes, terminals, settings, sends, and payments", () => {
    expect(classifyHostRisk({ action: "type", text: "secret", sensitive: true })).toBe("password");
    expect(
      classifyHostRisk({ action: "type", text: "hunter2" }, { windowTitle: "Sign in — Google" }),
    ).toBe("password");
    expect(classifyHostRisk({ action: "type", text: "rm -rf ./build" })).toBe("delete_file");
    expect(classifyHostRisk({ action: "launch", target: "powershell.exe" })).toBe("terminal");
    expect(classifyHostRisk({ action: "launch", target: "ms-settings:display" })).toBe(
      "system_settings",
    );
    expect(
      classifyHostRisk({ action: "key", key: "ctrl+enter" }, { windowTitle: "Inbox - Outlook" }),
    ).toBe("send_message");
    expect(classifyHostRisk({ action: "click", x: 1, y: 2 }, { windowTitle: "Checkout" })).toBe(
      "purchase",
    );
    expect(classifyHostRisk({ action: "launch", target: "notepad" })).toBeNull();
  });

  test("blocks a risky action until the matching category is approved", () => {
    const enabled = ["password", "terminal"] as const;
    expect(gateHostAction({ category: "password", enabled, approved: false })).toMatchObject({
      proceed: false,
      needsConfirmation: true,
    });
    expect(
      gateHostAction({
        category: "password",
        enabled,
        approved: true,
        approvedCategory: "terminal",
      }),
    ).toMatchObject({ needsConfirmation: true });
    expect(
      gateHostAction({
        category: "password",
        enabled,
        approved: true,
        approvedCategory: "password",
      }),
    ).toMatchObject({ proceed: true, needsConfirmation: false });
  });

  test("skips a category the user turned off", () => {
    expect(
      gateHostAction({ category: "purchase", enabled: ["password"], approved: false }),
    ).toMatchObject({ proceed: true, needsConfirmation: false });
  });

  test("the model cannot pre-approve itself inside the tool arguments", async () => {
    const typed: string[] = [];
    const result = await executeHostRequest(
      {
        action: "type",
        text: "secret",
        sensitive: true,
        approved: true,
        approvedCategory: "password",
      },
      readyState({ approved: false }),
      fakeActuator({ typeText: async (text) => void typed.push(text) }),
    );
    expect(result.needsConfirmation).toBe(true);
    expect(typed).toEqual([]);
  });
});

describe("kill switch", () => {
  test("Esc twice inside the window stops a live session", () => {
    let state = reduceKillSwitch(initialKillSwitch(), {
      type: "session",
      session: "controlling",
    }).state;
    const first = reduceKillSwitch(state, { type: "escape", at: 1_000 });
    expect(first.kill).toBe(false);
    const second = reduceKillSwitch(first.state, { type: "escape", at: 1_200 });
    expect(second.kill).toBe(true);
    expect(second.state.session).toBe("idle");
    state = first.state;
    const late = reduceKillSwitch(state, { type: "escape", at: 1_000 + 451 });
    expect(late.kill).toBe(false);
  });

  test("the shortcut and Stop work while paused, and Esc does not fire when idle", () => {
    const paused = reduceKillSwitch(initialKillSwitch(), {
      type: "session",
      session: "paused",
    }).state;
    expect(reduceKillSwitch(paused, { type: "shortcut" }).kill).toBe(true);
    expect(reduceKillSwitch(paused, { type: "stop" }).kill).toBe(true);
    expect(reduceKillSwitch(paused, { type: "escape", at: 10 }).kill).toBe(false);
    const idle = initialKillSwitch();
    expect(reduceKillSwitch(idle, { type: "shortcut" }).kill).toBe(false);
  });

  test("a physical mouse move or key is a takeover, a bot move is not", () => {
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 80, y: 0 },
        commanded: { x: 10, y: 0 },
        commandedAt: 1_000,
        now: 1_050,
      }),
    ).toBe(true);
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 12, y: 0 },
        commanded: { x: 12, y: 0 },
        commandedAt: 1_000,
        now: 1_050,
      }),
    ).toBe(false);
    expect(detectUserKey({ at: 500, botTypedAt: 490 })).toBe(false);
    expect(detectUserKey({ at: 500, botTypedAt: 100 })).toBe(true);
  });

  test("ignores the send click and the helper's own pointer, then resumes after idle", () => {
    const graceUntil = 3_000;
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 200, y: 0 },
        commanded: null,
        commandedAt: 0,
        now: 1_000,
        graceUntil,
      }),
    ).toBe(false);
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 400, y: 0 },
        commanded: { x: 400, y: 0 },
        commandedAt: 1_000,
        now: 6_000,
        graceUntil,
      }),
    ).toBe(false);
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 8, y: 0 },
        commanded: null,
        commandedAt: 0,
        now: 6_000,
        graceUntil,
      }),
    ).toBe(false);
    expect(
      detectUserMouse({
        previous: { x: 0, y: 0 },
        current: { x: 80, y: 40 },
        commanded: { x: 10, y: 10 },
        commandedAt: 1_000,
        now: 6_000,
        graceUntil,
      }),
    ).toBe(true);
    expect(detectUserKey({ at: 1_000, botTypedAt: 0, graceUntil })).toBe(false);
    expect(detectUserKey({ at: 4_000, botTypedAt: 0, graceUntil })).toBe(true);
    expect(detectUserClick({ at: 1_000, botClickedAt: 0, graceUntil })).toBe(false);
    expect(detectUserClick({ at: 4_000, botClickedAt: 3_900, graceUntil })).toBe(false);
    expect(detectUserClick({ at: 4_500, botClickedAt: 0, graceUntil })).toBe(true);
    expect(
      shouldAutoResumeHostPause({ held: false, lastInputAt: 1_000, now: 3_000 }),
    ).toBe(true);
    expect(
      shouldAutoResumeHostPause({ held: false, lastInputAt: 1_000, now: 2_500 }),
    ).toBe(false);
    expect(shouldAutoResumeHostPause({ held: true, lastInputAt: 1_000, now: 9_000 })).toBe(
      false,
    );
    expect(hostPauseFollowup({ waits: 0, resumed: true }).result.retry).toBe(true);
    expect(hostPauseFollowup({ waits: 0, resumed: true }).result.error).toMatch(/again/);
    expect(hostPauseFollowup({ waits: 0, resumed: false }).waits).toBe(1);
    expect(hostPauseFollowup({ waits: 3, resumed: false }).result.error).toMatch(/Resume/);
  });
});

describe("host execution with a fake actuator", () => {
  test("does not capture the screen when host control is off", async () => {
    let captures = 0;
    const result = await executeHostRequest(
      { action: "screenshot" },
      readyState({ optedIn: false, phase: "off" }),
      fakeActuator({
        capture: async (display) => {
          captures += 1;
          return shot(display);
        },
      }),
    );
    expect(captures).toBe(0);
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/not captured/);
    expect(hostControlAllowed({ optedIn: false, master: true, phase: "off" }).ok).toBe(false);
  });

  test("clicks the physical pixel that matches the screenshot", async () => {
    const moves: Array<{ x: number; y: number }> = [];
    const result = await executeHostRequest(
      { action: "click", x: 640, y: 360 },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
      }),
      fakeActuator({
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) moves.push({ x: last.x, y: last.y });
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(moves).toEqual([{ x: 960, y: 540 }]);
  });

  test("asks before typing into a password window and types only after approval", async () => {
    const typed: string[] = [];
    const actuator = fakeActuator({
      frontWindow: async () => "Password",
      typeText: async (text) => void typed.push(text),
    });
    const blocked = await executeHostRequest(
      { action: "type", text: "secret" },
      readyState(),
      actuator,
    );
    expect(blocked.needsConfirmation).toBe(true);
    expect(blocked.category).toBe("password");
    expect(typed).toEqual([]);
    const allowed = await executeHostRequest(
      blocked.pending,
      readyState({ approved: true, approvedCategory: "password" }),
      actuator,
    );
    expect(allowed.ok).toBe(true);
    expect(typed).toEqual(["secret"]);
  });

  test("stops before the next action when the kill switch is down", async () => {
    let clicks = 0;
    const result = await executeHostRequest(
      { action: "click", x: 10, y: 10 },
      readyState({
        frame: frameFor(primary, 1280, 720),
        halted: () => true,
      }),
      fakeActuator({
        button: async () => {
          clicks += 1;
        },
      }),
    );
    expect(result.stopped).toBe(true);
    expect(clicks).toBe(0);
  });

  test("omits a second identical screenshot and still captures after a click", async () => {
    let captures = 0;
    const actuator = fakeActuator({
      capture: async (display) => {
        captures += 1;
        return { ...shot(display), hash: "same" };
      },
    });
    const first = await executeHostRequest({ action: "screenshot" }, readyState(), actuator);
    expect(first.image?.data).toBe("jpeg");
    const second = await executeHostRequest(
      { action: "screenshot" },
      readyState({ frame: first.frame, hash: "same" }),
      actuator,
    );
    expect(second.unchanged).toBe(true);
    expect(second.image).toBeUndefined();
    const beforeClick = captures;
    await executeHostRequest(
      { action: "click", x: 1, y: 1 },
      readyState({ frame: first.frame, hash: "same", mouseSpeed: "instant" }),
      actuator,
    );
    expect(captures).toBe(beforeClick + 1);
  });

  test("pauses when the user takes the pointer mid-batch", async () => {
    let polls = 0;
    const result = await executeHostRequest(
      {
        action: "batch",
        actions: [{ action: "screenshot" }, { action: "click", x: 4, y: 4 }],
      },
      readyState({
        pollUser: () => {
          polls += 1;
          return polls > 1 ? "mouse" : null;
        },
      }),
      fakeActuator(),
    );
    expect(result.paused).toBe(true);
    expect(result.takeover).toBe("mouse");
    expect(result.completed.map((step) => step.action)).toEqual(["screenshot"]);
  });
});

describe("routing and mouse speed", () => {
  test("local tasks go to the host and web-only tasks stay on the VM", () => {
    expect(routeComputerSurface("open Notepad on my computer")).toBe("host");
    expect(routeComputerSurface("open https://example.com and read the page")).toBe("vm");
    expect(
      routeComputerSurface("download the report in the browser and save it to my computer"),
    ).toBe("split");
  });

  test("instant mouse jumps, visible mouse walks", () => {
    expect(mouseTrail({ x: 0, y: 0 }, { x: 100, y: 0 }, "instant")).toEqual({
      points: [{ x: 100, y: 0 }],
      delayMs: 0,
    });
    const visible = mouseTrail({ x: 0, y: 0 }, { x: 120, y: 0 }, "visible");
    expect(visible.points).toHaveLength(12);
    expect(visible.points[0]).toEqual({ x: 10, y: 0 });
    expect(visible.delayMs).toBe(16);
  });

  test("the schema rejects a batch that is too long", () => {
    const parsed = HOST_COMPUTER_PARAMETERS.safeParse({
      action: "batch",
      actions: Array.from({ length: 6 }, () => ({ action: "windows" })),
    });
    expect(parsed.success).toBe(false);
  });
});

describe("desktop bundle", () => {
  test("the electron main process compiles this same module", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "host-computer.ts"), "utf8");
    const electronCopy = readFileSync(join(here, "../../desktop/src/host-computer.ts"), "utf8");
    expect(electronCopy).toBe(source);
  });
});

function shot(display: HostDisplay) {
  return {
    jpegBase64: "jpeg",
    width: display.index === 0 ? 1280 : 960,
    height: display.index === 0 ? 720 : 540,
    hash: `hash-${display.id}`,
  };
}

function readyState(patch: Partial<HostExecState> = {}): HostExecState {
  return {
    optedIn: true,
    master: true,
    phase: "controlling",
    mouseSpeed: "fast",
    pointerSpace: "dip",
    confirmCategories: [
      "send_message",
      "purchase",
      "delete_file",
      "password",
      "terminal",
      "system_settings",
    ],
    approved: false,
    displays: [primary, secondary],
    frame: null,
    hash: null,
    halted: () => false,
    pollUser: () => null,
    ...patch,
  };
}

function fakeActuator(patch: Partial<HostActuator> = {}): HostActuator {
  return {
    capture: async (display) => shot(display),
    pointer: async () => ({ x: 0, y: 0, dipX: 0, dipY: 0 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [{ id: "1", title: "Notepad", app: "notepad" }],
    frontWindow: async () => "Notepad",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    ...patch,
  };
}
