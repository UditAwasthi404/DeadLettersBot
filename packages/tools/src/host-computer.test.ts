import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONFIRM_CATEGORIES,
  type HostActuator,
  type HostDisplay,
  type HostElement,
  type HostExecState,
  type HostFrame,
  areOppositeToggleLabels,
  assertSingleMaster,
  classifyHostControl,
  classifyHostRisk,
  cleanControlLabel,
  createHostActionLedger,
  createHostLinkState,
  detectUserClick,
  detectUserKey,
  detectUserMouse,
  dipToPhysical,
  downscaleSize,
  executeHostRequest,
  filterCatalogForHostMaster,
  frameSample,
  gateHostAction,
  hostApprovalDigest,
  hostControlAllowed,
  hostControlRedisValue,
  hostControlRefusal,
  hostPauseFollowup,
  hostRunOpensWindow,
  initialKillSwitch,
  inspectDestinationBeforeRetry,
  isToggleControlLabel,
  isVmDesktopSubstitute,
  modelPointToPointer,
  mouseTrail,
  nextMasterFlags,
  normalizeHostRunCommand,
  parseHostControlReport,
  parseHostRequest,
  reduceKillSwitch,
  rejectDuplicateHostAction,
  rememberHostAction,
  resolveHostSurface,
  routeComputerSurface,
  shouldAttachCapture,
  shouldAutoResumeHostPause,
  verifyDragDrop,
  verifyOpenRow,
  verifyTypedRange,
  waitForHostSettle,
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
      gateHostAction({ category: "terminal", enabled: ["password"], approved: false }),
    ).toMatchObject({ proceed: true, needsConfirmation: false });
  });

  test("L3 purchase still pauses even when the category is turned off", () => {
    expect(
      gateHostAction({ category: "purchase", enabled: ["password"], approved: false }),
    ).toMatchObject({ proceed: false, needsConfirmation: true, category: "purchase" });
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

  test("ignores the send click and the helper's own pointer, and stays paused until Resume", () => {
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
    expect(shouldAutoResumeHostPause({ held: false, lastInputAt: 1_000, now: 3_000 })).toBe(false);
    expect(shouldAutoResumeHostPause({ held: false, lastInputAt: 1_000, now: 60_000 })).toBe(false);
    expect(shouldAutoResumeHostPause({ held: false, lastInputAt: 1_000, now: 2_500 })).toBe(false);
    expect(shouldAutoResumeHostPause({ held: true, lastInputAt: 1_000, now: 9_000 })).toBe(false);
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

  test("clicks a control by name on a 1920x1080 screen at 125% scaling", async () => {
    const laptop: HostDisplay = {
      ...primary,
      dipWidth: 1536,
      dipHeight: 864,
      scaleFactor: 1.25,
    };
    const obs: HostElement[] = [
      {
        name: "Start Streaming",
        role: "Button",
        scope: "window",
        x: 1680,
        y: 694,
        w: 148,
        h: 32,
        enabled: true,
      },
      {
        name: "Start Recording",
        role: "Button",
        scope: "window",
        x: 1680,
        y: 740,
        w: 148,
        h: 32,
        enabled: true,
      },
      {
        name: "Start",
        role: "Button",
        scope: "taskbar",
        x: 470,
        y: 1026,
        w: 46,
        h: 48,
        enabled: true,
      },
    ];
    const moves: Array<{ x: number; y: number }> = [];
    const clicks: number[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "start recording" },
      readyState({
        displays: [laptop],
        frame: frameFor(laptop, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
      }),
      fakeActuator({
        elements: async () => obs,
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) moves.push({ x: last.x, y: last.y });
        },
        button: async (_button, count) => void clicks.push(count),
      }),
    );
    expect(result.ok).toBe(true);
    expect(moves).toEqual([{ x: 1754, y: 756 }]);
    expect(clicks).toEqual([1]);
    expect(result.summary).toContain('Clicked "Start Recording" at 1169,504.');

    const listed = await executeHostRequest(
      { action: "elements", query: "start" },
      readyState({
        displays: [laptop],
        frame: frameFor(laptop, 1280, 720),
        pointerSpace: "physical",
      }),
      fakeActuator({ elements: async () => obs }),
    );
    expect(listed.elements).toEqual([
      { name: "Start Streaming", role: "Button", where: "window", x: 1169, y: 473 },
      { name: "Start Recording", role: "Button", where: "window", x: 1169, y: 504 },
      { name: "Start", role: "Button", where: "taskbar", x: 329, y: 700 },
    ]);
  });

  test("a missing control lists what is visible, and Send by name still asks first", async () => {
    const actuator = fakeActuator({
      elements: async () => [
        {
          name: "Stop Recording",
          role: "Button",
          scope: "window",
          x: 100,
          y: 100,
          w: 80,
          h: 30,
          enabled: true,
        },
        {
          name: "Send",
          role: "Button",
          scope: "window",
          x: 300,
          y: 300,
          w: 60,
          h: 30,
          enabled: true,
        },
      ],
    });
    const missing = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState({ frame: frameFor(primary, 1280, 720) }),
      actuator,
    );
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain('No visible control named "Start Recording"');
    expect(missing.error).toContain('"Stop Recording"');
    expect(missing.error).toContain("Similar controls");
    const send = await executeHostRequest(
      { action: "click", element: "Send" },
      readyState({ frame: frameFor(primary, 1280, 720) }),
      actuator,
    );
    expect(send.needsConfirmation).toBe(true);
    expect(send.category).toBe("send_message");
    expect(parseHostRequest({ action: "click" })).toEqual({
      ok: false,
      error:
        "click requires mark (a number on the screenshot), element (the control's visible name) or x and y",
    });
  });

  test("a toggle is clicked once: the result says it now reads Stop Recording and a repeat is refused", async () => {
    const laptop: HostDisplay = { ...primary, dipWidth: 1536, dipHeight: 864, scaleFactor: 1.25 };
    let label = "Start Recording";
    const clicks: number[] = [];
    const actuator = fakeActuator({
      elements: async () => [
        {
          name: label,
          role: "Button",
          scope: "window",
          x: 1680,
          y: 740,
          w: 148,
          h: 32,
          enabled: true,
        },
      ],
      nameAt: async () => label,
      button: async (_button, count) => {
        clicks.push(count);
        label = "Stop Recording";
      },
    });
    const recent: NonNullable<HostExecState["recent"]> = { last: null };
    const base = {
      displays: [laptop],
      frame: frameFor(laptop, 1280, 720),
      pointerSpace: "physical" as const,
      mouseSpeed: "instant" as const,
      recent,
    };
    const first = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState(base),
      actuator,
    );
    expect(first.ok).toBe(true);
    expect(first.summary).toContain('The control now reads "Stop Recording"');
    expect(first.summary).not.toContain("looks the same");

    const byName = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState(base),
      actuator,
    );
    expect(byName.ok).toBe(false);
    expect(byName.error).toContain('No visible control named "Start Recording"');

    const byPoint = await executeHostRequest(
      { action: "click", x: 1169, y: 504 },
      readyState(base),
      actuator,
    );
    expect(byPoint.ok).toBe(false);
    expect(byPoint.error).toContain("you already clicked this spot");
    expect(byPoint.error).toContain("again:true");
    expect(clicks).toEqual([1]);

    const forced = await executeHostRequest(
      { action: "click", x: 1169, y: 504, again: true },
      readyState(base),
      actuator,
    );
    expect(forced.ok).toBe(true);
    expect(clicks).toEqual([1, 1]);
  });

  test("clicks the center of a numbered mark from the latest screenshot", async () => {
    const moves: Array<{ x: number; y: number }> = [];
    const marks = {
      list: [{ id: 4, name: "Start Recording", source: "uia", x: 640, y: 360 }],
    };
    const result = await executeHostRequest(
      { action: "click", mark: 4, element: "Start Recording" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        marks,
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
    expect(result.summary).toContain('Clicked "Start Recording"');

    const wrong = await executeHostRequest(
      { action: "click", mark: 4, element: "Stop Recording" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        marks,
      }),
      fakeActuator({
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) moves.push({ x: last.x, y: last.y });
        },
      }),
    );
    expect(wrong.ok).toBe(false);
    expect(wrong.error).toContain('Mark 4 is "Start Recording", not "Stop Recording"');
    expect(wrong.error).toContain('No current mark is named "Stop Recording"');
    expect(moves).toEqual([{ x: 960, y: 540 }]);
  });

  test("a wrong mark number clicks the one mark whose name matches", async () => {
    const moves: Array<{ x: number; y: number }> = [];
    const result = await executeHostRequest(
      { action: "click", mark: 4, element: "API keys | Google AI Studio" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        marks: {
          list: [
            { id: 4, name: "Personal Profile", source: "uia", x: 100, y: 40 },
            { id: 12, name: "API keys I Google Al Studio", source: "ocr", x: 640, y: 24 },
          ],
        },
      }),
      fakeActuator({
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) moves.push({ x: last.x, y: last.y });
        },
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.summary).toContain("API keys I Google Al Studio");
    expect(moves).toEqual([{ x: 960, y: 36 }]);
  });

  test("accepts an OCR mark whose leading glyph was misread", async () => {
    const marks = {
      list: [{ id: 48, name: "Q Search Wikipedia", source: "ocr", x: 600, y: 200 }],
    };
    const result = await executeHostRequest(
      { action: "type", mark: 48, element: "Search Wikipedia", text: "Alan Turing" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        marks,
      }),
      fakeActuator(),
    );
    expect(result.ok).toBe(true);
  });

  test("a run that opens a browser fixes the app name and returns fresh marks", async () => {
    const ran: string[] = [];
    const result = await executeHostRequest(
      { action: "run", command: 'Start-Process microsoft-edge "https://example.com"' },
      readyState({ confirmCategories: [], marks: { list: [] } }),
      fakeActuator({
        runCommand: async (command) => {
          ran.push(command);
          return { exitCode: 0, output: "", timedOut: false };
        },
        capture: async (display) => ({
          ...shot(display),
          marks: [{ id: 1, name: "Search", source: "uia", role: "Edit", x: 10, y: 10 }],
        }),
      }),
    );
    expect(ran).toEqual(['Start-Process msedge "https://example.com"']);
    expect(result.ok).toBe(true);
    expect(result.marks).toEqual([{ id: 1, name: "Search", role: "Edit" }]);
    expect(normalizeHostRunCommand('Start-Process "Google Chrome" x')).toBe(
      'Start-Process "chrome" x',
    );
    expect(normalizeHostRunCommand("Start-Process brave x")).toBe("Start-Process brave x");
    expect(hostRunOpensWindow("Get-ChildItem")).toBe(false);
    expect(hostRunOpensWindow("Start-Process foo -Wait")).toBe(false);
  });

  test("launch reports a tray-hidden app that was brought back", async () => {
    const result = await executeHostRequest(
      { action: "launch", target: "OBS Studio" },
      readyState(),
      fakeActuator({ launchApp: async () => "was already running (hidden in the tray)" }),
    );
    expect(result.summary).toContain("OBS Studio: was already running (hidden in the tray).");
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
    expect(blocked.sensitiveGatePaused).toBe(true);
    expect(blocked.paused).toBe(true);
    expect(typed).toEqual([]);
    const allowed = await executeHostRequest(
      blocked.pending,
      readyState({ approved: true, approvedCategory: "password" }),
      actuator,
    );
    expect(allowed.ok).toBe(true);
    expect(typed).toEqual(["secret"]);
  });

  test("an approval does not carry over when the target changes", async () => {
    const clicks: string[] = [];
    const actuator = fakeActuator({
      frontWindow: async () => "Checkout",
      button: async () => void clicks.push("click"),
      elements: async () => [control("Pay now", "button", 40, 40)],
    });
    const blocked = await executeHostRequest(
      { action: "click", element: "Pay now" },
      readyState(),
      actuator,
    );
    expect(blocked.needsConfirmation).toBe(true);
    expect(blocked.approvalDigest).toBeTruthy();
    const moved = await executeHostRequest(
      { action: "click", element: "Pay later" },
      readyState({
        approved: true,
        approvedCategory: "purchase",
        approvalDigest: blocked.approvalDigest,
      }),
      fakeActuator({
        frontWindow: async () => "Checkout",
        button: async () => void clicks.push("click"),
        elements: async () => [control("Pay later", "button", 40, 40)],
      }),
    );
    expect(moved.needsConfirmation).toBe(true);
    expect(moved.inputIssued).toBe(false);
    expect(clicks).toEqual([]);
    const same = hostApprovalDigest({
      category: "purchase",
      action: "click",
      element: "Pay now",
      windowTitle: "Checkout",
      targetName: "Pay now",
    });
    expect(blocked.approvalDigest).toBe(same);
  });

  test("runs a command and returns its output once terminal confirmation is off", async () => {
    const ran: string[] = [];
    const actuator = fakeActuator({
      runCommand: async (command) => {
        ran.push(command);
        return { exitCode: 0, output: "v22.1.0\n", timedOut: false };
      },
    });
    const asked = await executeHostRequest(
      { action: "run", command: "node --version" },
      readyState(),
      actuator,
    );
    expect(asked.needsConfirmation).toBe(true);
    expect(asked.category).toBe("terminal");
    expect(ran).toEqual([]);
    const result = await executeHostRequest(
      { action: "run", command: "node --version" },
      readyState({ confirmCategories: ["password", "purchase", "delete_file"] }),
      actuator,
    );
    expect(result.ok).toBe(true);
    expect(result.output).toBe("v22.1.0");
    expect(ran).toEqual(["node --version"]);
  });

  test("reports a failing command with its output and still asks before deleting", async () => {
    const actuator = fakeActuator({
      runCommand: async () => ({ exitCode: 1, output: "not found", timedOut: false }),
    });
    const terminalOpen = readyState({ confirmCategories: ["delete_file"] });
    const failed = await executeHostRequest(
      { action: "run", command: "git status" },
      terminalOpen,
      actuator,
    );
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe("Command exited with code 1.");
    expect(failed.output).toBe("not found");
    const deleting = await executeHostRequest(
      { action: "run", command: "Remove-Item C:\\temp\\x" },
      terminalOpen,
      actuator,
    );
    expect(deleting.needsConfirmation).toBe(true);
    expect(deleting.category).toBe("delete_file");
    expect(parseHostRequest({ action: "run" })).toEqual({
      ok: false,
      error: "run requires command",
    });
  });

  test("presses enter when type includes key or submit, and flags unchanged clicks", async () => {
    const typed: string[] = [];
    const keys: string[][] = [];
    let field = "";
    const actuator = fakeActuator({
      typeText: async (text) => {
        typed.push(text);
        field = text;
      },
      key: async (tokens) => void keys.push(tokens),
      readField: async () => ({ id: "q", name: "Search", value: field, focused: true }),
      capture: async (display) => ({ ...shot(display), hash: "same" }),
    });
    const viaKey = await executeHostRequest(
      { action: "type", text: "headphones", key: "enter" },
      readyState(),
      actuator,
    );
    expect(viaKey.ok).toBe(true);
    expect(viaKey.summary).toContain("Typed text and pressed enter.");
    field = "";
    const viaSubmit = await executeHostRequest(
      { action: "type", text: "flights", submit: true },
      readyState({ frame: viaKey.frame, hash: "other" }),
      actuator,
    );
    expect(viaSubmit.ok).toBe(true);
    expect(typed).toEqual(["headphones", "flights"]);
    expect(keys).toEqual([["enter"], ["enter"]]);

    const missedClick = await executeHostRequest(
      { action: "click", x: 100, y: 100 },
      readyState({ frame: viaKey.frame, hash: "same", mouseSpeed: "instant" }),
      actuator,
    );
    expect(missedClick.unchanged).toBe(true);
    expect(missedClick.summary).toContain("Do not click the same spot again");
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

describe("host navigation latency", () => {
  const frame = frameFor(primary, 1280, 720);

  test("a slow launch uses fewer foreground checks without giving up its timeout", async () => {
    let polls = 0;
    let budget = 0;
    const elapsed = Date.now();
    const result = await waitForHostSettle(
      fakeActuator({
        frontWindow: async () => {
          polls += 1;
          return "Notepad";
        },
        wait: async (ms) => {
          budget += ms;
        },
      }),
      "Notepad",
      1200,
      { expectWindowChange: true },
    );
    expect(result).toBe("Notepad");
    expect(polls).toBeLessThanOrEqual(17);
    expect(budget + Date.now() - elapsed).toBeGreaterThanOrEqual(1200);
  });

  test("a settled same-title search skips the 350 ms title wait and verifies before submitting", async () => {
    let waited = 0;
    let value = "";
    let submitted = false;
    const events: string[] = [];
    const result = await executeHostRequest(
      { action: "type", text: "maps", submit: true },
      readyState({ frame, hash: "prior" }),
      fakeActuator({
        frontWindow: async () => "Search - Google Chrome",
        typeText: async (text) => {
          value = text;
        },
        readField: async () => {
          events.push(`read ${value}`);
          return { id: "q", name: "Search", value, focused: true };
        },
        key: async (key) => {
          events.push(key.join("+"));
          value = "";
          submitted = true;
        },
        wait: async (ms) => {
          waited += ms;
        },
        settleScreen: async () => {
          events.push("paint");
          return "settled";
        },
        capture: async (display) => {
          events.push("capture");
          return {
            ...shot(display),
            hash: submitted ? "results" : "prior",
            frontWindow: "Search - Google Chrome",
            screenText: submitted ? "Search results for maps" : "",
          };
        },
      }),
    );
    expect(result.verified).toBe(true);
    expect(events).toEqual(["read ", "read maps", "enter", "paint", "capture"]);
    expect(waited).toBe(0);
  });

  test("an unchanged paint still waits for a late browser title before capturing", async () => {
    let elapsed = 0;
    const title = () => (elapsed < 90 ? "Search - Edge" : "Results - Edge");
    let value = "";
    const result = await executeHostRequest(
      { action: "type", text: "maps", submit: true },
      readyState({ frame, hash: "prior" }),
      fakeActuator({
        frontWindow: async () => title(),
        typeText: async (text) => {
          value = text;
        },
        readField: async () => ({ id: "q", name: "Search", value, focused: true }),
        key: async () => {
          value = "";
        },
        wait: async (ms) => {
          elapsed += ms;
        },
        settleScreen: async () => "unchanged",
        capture: async (display) => ({ ...shot(display), frontWindow: title() }),
      }),
    );
    expect(result.frontWindow).toBe("Results - Edge");
    expect(elapsed).toBeGreaterThanOrEqual(90 + 150);
    expect(result.verified).toBe(true);
  });

  test("a short click uses one fresh pre-input scan, one direct move and a separate readback", async () => {
    let clicked = false;
    const titleReads: boolean[] = [];
    const scans: string[] = [];
    const moves: Array<{ count: number; delay: number; x?: number; y?: number }> = [];
    const result = await executeHostRequest(
      { action: "click", element: "Filters" },
      readyState({ frame, hash: "same", pointerSpace: "physical", link: createHostLinkState() }),
      fakeActuator({
        frontWindow: async () => {
          titleReads.push(clicked);
          return "Notepad";
        },
        elements: async () => {
          scans.push(clicked ? "after" : "before");
          return [control(clicked ? "Sort" : "Filters", "Button", 300, 300)];
        },
        pointer: async () => ({ x: 294, y: 294, dipX: 196, dipY: 196 }),
        move: async (path, delay) => {
          moves.push({ count: path.length, delay, x: path[0]?.x, y: path[0]?.y });
        },
        button: async () => {
          clicked = true;
        },
        capture: async (display) => ({ ...shot(display), hash: "same" }),
      }),
    );
    expect(scans).toEqual(["before", "after"]);
    expect(titleReads.filter((afterClick) => !afterClick)).toHaveLength(1);
    expect(moves).toEqual([{ count: 1, delay: 0, x: 300, y: 300 }]);
    expect(result.verified).toBe(true);
  });

  test("never clicks an obsolete mark when a disconnected display prevents refreshing it", async () => {
    let clicked = false;
    const result = await executeHostRequest(
      { action: "click", mark: 1, element: "Filters" },
      readyState({
        frame,
        marks: { list: [{ id: 1, name: "Filters", source: "uia", role: "Button", x: 20, y: 20 }] },
      }),
      fakeActuator({
        displays: () => [],
        elements: async () => [control("Sort", "Button", 20, 20)],
        button: async () => {
          clicked = true;
        },
      }),
    );
    expect(result.verified).toBe(false);
    expect(result.error).toContain("display is not connected");
    expect(clicked).toBe(false);
  });

  test("the first document frame supplies the rows and preserves control roles", async () => {
    let captures = 0;
    const result = await executeHostRequest(
      { action: "read_document", query: "Oranges" },
      readyState({ marks: { list: [] } }),
      fakeActuator({
        capture: async (display) => {
          captures += 1;
          return {
            ...shot(display),
            rawElements: [control("Oranges", "ListItem", 400, 300)],
            marks: [{ id: 1, name: "Next", source: "uia", role: "Button", x: 10, y: 10 }],
          };
        },
      }),
    );
    expect(result.document?.matches).toEqual([1]);
    expect(result.document?.rows[1]?.cells).toEqual(["Oranges"]);
    expect(result.marks).toEqual([{ id: 1, name: "Next", role: "Button" }]);
    expect(captures).toBe(1);
  });

  test("scrolling a native pane invalidates the initial frame before returning the latest text", async () => {
    let moved = false;
    const captures: boolean[] = [];
    const result = await executeHostRequest(
      { action: "read_document", element: "Fruit", query: "Oranges" },
      readyState(),
      fakeActuator({
        capture: async (display) => {
          captures.push(moved);
          return {
            ...shot(display),
            hash: String(moved),
            screenText: moved ? "Oranges" : "Apples",
          };
        },
        scrollPanes: async () => [
          {
            id: "fruit",
            name: "Fruit",
            role: "List",
            x: 0,
            y: 0,
            w: 400,
            h: 100,
            verticalPercent: moved ? 100 : 0,
            verticalViewSize: 50,
          },
        ],
        scrollPane: async () => {
          moved = true;
          return true;
        },
        readPane: async () =>
          (moved ? ["Pears", "Oranges"] : ["Apples", "Pears"]).map((text, i) => ({
            text,
            x: 10,
            y: 10 + 50 * i,
            w: 100,
            h: 20,
          })),
      }),
    );
    expect(result.ok).toBe(true);
    expect(captures).toEqual([false, true]);
    expect(result.screenText).toBe("Oranges");
  });
});

describe("routing and mouse speed", () => {
  test("local tasks go to the host and web-only tasks stay on the VM", () => {
    expect(routeComputerSurface("open Notepad on my computer")).toBe("host");
    expect(routeComputerSurface("open https://example.com and read the page")).toBe("vm");
    expect(routeComputerSurface("On this PC, open https://example.com in Chrome")).toBe("host");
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

  test("the schema rejects a batch that is too long and allows up to 30s wait", () => {
    const parsed = HOST_COMPUTER_PARAMETERS.safeParse({
      action: "batch",
      actions: Array.from({ length: 6 }, () => ({ action: "windows" })),
    });
    expect(parsed.success).toBe(false);
    expect(HOST_COMPUTER_PARAMETERS.safeParse({ action: "wait", ms: 15_000 }).success).toBe(true);
  });

  test("verifies real toggle flips, never lies when a click hits an unrelated control, and blocks self/modal clicks", async () => {
    expect(areOppositeToggleLabels("Start Recording", "Stop Recording")).toBe(true);
    expect(areOppositeToggleLabels("Play", "Pause")).toBe(true);
    expect(areOppositeToggleLabels("Start Recording", "Agent")).toBe(false);
    expect(areOppositeToggleLabels("New File...", "Restricted Mode...")).toBe(false);
    expect(isToggleControlLabel("Start Recording")).toBe(true);
    expect(isToggleControlLabel("New File...")).toBe(false);
    expect(cleanControlLabel("\uE068 index.html")).toBe("index.html");

    const frame = frameFor(primary, 1280, 720);
    // 1. Clicking Start Recording when another control ("Agent") is read back must NOT lie "so the click worked".
    const recent: NonNullable<HostExecState["recent"]> = { last: null };
    const hitWrong = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant", recent }),
      fakeActuator({
        elements: async () => [
          {
            name: "Start Recording",
            role: "Button",
            scope: "window",
            x: 600,
            y: 300,
            w: 100,
            h: 30,
            enabled: true,
          },
        ],
        nameAt: async () => "Agent",
      }),
    );
    expect(hitWrong.summary).not.toContain("so the click worked");
    expect(recent.last).toBeNull();

    // 2. Clicking Start Recording when it stays Start Recording marks verified: false.
    const unchangedToggle = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant" }),
      fakeActuator({
        elements: async () => [
          {
            name: "Start Recording",
            role: "Button",
            scope: "window",
            x: 600,
            y: 300,
            w: 100,
            h: 30,
            enabled: true,
          },
        ],
        nameAt: async () => "Start Recording",
      }),
    );
    expect(unchangedToggle.verified).toBe(false);
    expect(unchangedToggle.summary).toContain("did NOT change state");

    // 3. Self-PID shield refuses clicking DeadLettersBot's own window/HUD.
    let selfClicks = 0;
    const selfBlocked = await executeHostRequest(
      { action: "click", x: 640, y: 700 },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant" }),
      fakeActuator({
        windowAt: async () => ({
          pid: 999,
          title: "Controlling this PC",
          app: "electron",
          self: true,
        }),
        button: async () => {
          selfClicks += 1;
        },
      }),
    );
    expect(selfBlocked.ok).toBe(false);
    expect(selfBlocked.verified).toBe(false);
    expect(selfBlocked.error).toContain("DeadLettersBot");
    expect(selfClicks).toBe(0);

    // 4. Modal blocker refuses clicking a disabled owner window and names the modal dialog.
    const modalBlocked = await executeHostRequest(
      { action: "click", element: "Start Recording" },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant" }),
      fakeActuator({
        elements: async () => [
          {
            name: "Start Recording",
            role: "Button",
            scope: "window",
            x: 600,
            y: 300,
            w: 100,
            h: 30,
            enabled: true,
            pid: 42,
          },
        ],
        windowAt: async () => ({
          pid: 42,
          title: "OBS 33.0.1",
          app: "obs64",
          disabled: true,
          blocker: "OBS Studio Crash Detected",
        }),
      }),
    );
    expect(modalBlocked.ok).toBe(false);
    expect(modalBlocked.error).toContain("OBS Studio Crash Detected");

    // 5. A wrong mark number clicks the unique control with that name; codicons match cleanly; run omits stale Marks legend.
    const marks = {
      list: [
        { id: 21, name: "Accounts", source: "uia", x: 40, y: 500 },
        { id: 45, name: "Trust", source: "uia", x: 600, y: 400 },
        { id: 46, name: "\uE068 index.html", source: "uia", x: 120, y: 200 },
      ],
    };
    const shiftedMoves: Array<{ x: number; y: number }> = [];
    const shifted = await executeHostRequest(
      { action: "click", mark: 21, element: "Trust" },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant", marks }),
      fakeActuator({
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) shiftedMoves.push({ x: last.x, y: last.y });
        },
      }),
    );
    expect(shifted.ok).toBe(true);
    expect(shifted.summary).toContain('Clicked "Trust"');
    expect(shiftedMoves).toEqual([{ x: 900, y: 600 }]);

    const ambiguous = await executeHostRequest(
      { action: "click", mark: 21, element: "Trust" },
      readyState({
        frame,
        pointerSpace: "physical",
        mouseSpeed: "instant",
        marks: {
          list: [
            { id: 21, name: "Accounts", source: "uia", x: 40, y: 500 },
            { id: 45, name: "Trust", source: "uia", x: 600, y: 400 },
            { id: 47, name: "Trust", source: "uia", x: 700, y: 400 },
          ],
        },
      }),
      fakeActuator(),
    );
    expect(ambiguous.ok).toBe(false);
    expect(ambiguous.error).toContain('More than one mark matches "Trust"');

    const codiconClick = await executeHostRequest(
      { action: "click", mark: 46, element: "index.html" },
      readyState({ frame, pointerSpace: "physical", mouseSpeed: "instant", marks }),
      fakeActuator(),
    );
    expect(codiconClick.ok).toBe(true);

    const ran = await executeHostRequest(
      { action: "run", command: "Write-Output ok" },
      readyState({ confirmCategories: ["delete_file"], marks }),
      fakeActuator({
        runCommand: async () => ({ exitCode: 0, output: "ok", timedOut: false }),
      }),
    );
    expect(ran.ok).toBe(true);
    expect(ran.verified).toBe(true);
    expect(ran.summary).not.toContain("Marks:");
    expect(ran.marks).toBeUndefined();

    expect(DEFAULT_CONFIRM_CATEGORIES).toEqual([]);
    const moved: Array<{ x: number; y: number }> = [];
    const ocrFallback = await executeHostRequest(
      { action: "click", element: "Trust Workspace" },
      readyState({
        frame,
        pointerSpace: "physical",
        mouseSpeed: "instant",
        confirmCategories: DEFAULT_CONFIRM_CATEGORIES,
        marks: {
          list: [{ id: 19, name: "Trust Workspace", source: "ocr", x: 640, y: 420 }],
        },
      }),
      fakeActuator({
        elements: async () => [],
        move: async (path) => {
          for (const point of path) moved.push({ x: point.x, y: point.y });
        },
      }),
    );
    expect(ocrFallback.ok).toBe(true);
    expect(ocrFallback.summary).toContain('Clicked "Trust Workspace" at 640,420.');
    expect(moved.length).toBeGreaterThan(0);
  });
});

describe("desktop bundle", () => {
  test("the electron main process compiles this same module", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(join(here, "host-computer.ts"), "utf8");
    const electronCopy = readFileSync(join(here, "../../desktop/src/host-computer.ts"), "utf8");
    expect(electronCopy).toBe(source);
  });

  test("batch schema accepts omitted action when actions array is provided and captures after each step", async () => {
    const { HOST_COMPUTER_PARAMETERS } = await import("./host-schema.ts");
    const parsedSchema = HOST_COMPUTER_PARAMETERS.safeParse({
      actions: [
        { action: "click", x: 120, y: 80 },
        { action: "type", text: "hello" },
      ],
    });
    expect(parsedSchema.success).toBe(true);

    let captures = 0;
    let seq = 0;
    const actuator = fakeActuator({
      capture: async (display) => {
        captures += 1;
        seq += 1;
        return { ...shot(display), hash: `batch-${seq}` };
      },
    });
    const initShot = await executeHostRequest(
      { action: "screenshot" },
      readyState({ confirmCategories: [] }),
      actuator,
    );
    expect(initShot.ok).toBe(true);
    captures = 0;
    const state = readyState({
      confirmCategories: [],
      frame: initShot.frame,
      hash: initShot.hash,
    });
    const res = await executeHostRequest(
      {
        actions: [
          { action: "click", x: 100, y: 100 },
          { action: "type", text: "world" },
          { action: "key", key: "enter" },
        ],
      },
      state,
      actuator,
    );
    expect(res.ok).toBe(true);
    expect(res.completed).toHaveLength(3);
    expect(typeof res.completed[0]?.durationMs).toBe("number");
    // Early-stop needs a compare capture after each mutating batch step.
    expect(captures).toBe(3);
  });

  test("speculative batch stops when a precondition window does not match", async () => {
    let seq = 0;
    const actuator = fakeActuator({
      capture: async (display) => {
        seq += 1;
        return { ...shot(display), hash: `pre-${seq}` };
      },
      frontWindow: async () => "Calculator",
      elements: async () => [
        {
          name: "Search",
          role: "Edit",
          scope: "window",
          x: 10,
          y: 10,
          w: 80,
          h: 20,
          enabled: true,
        },
      ],
    });
    const result = await executeHostRequest(
      {
        actions: [
          { action: "click", element: "Search" },
          { action: "type", element: "Search", text: "hello", expectWindow: "Notepad" },
        ],
      },
      readyState({ confirmCategories: [] }),
      actuator,
    );
    expect(result.ok).toBe(false);
    expect(result.batchStopped?.reason).toMatch(/precondition failed/);
    expect(result.completed.length).toBeLessThan(2);
  });

  test("speculative batch stops when the UIA digest precondition misses", async () => {
    let seq = 0;
    const actuator = fakeActuator({
      capture: async (display) => {
        seq += 1;
        return { ...shot(display), hash: `digest-${seq}` };
      },
      frontWindow: async () => "Wikipedia - Edge",
      elements: async () => [
        {
          name: "Search",
          role: "Edit",
          scope: "window",
          x: 10,
          y: 10,
          w: 80,
          h: 20,
          enabled: true,
        },
      ],
    });
    const result = await executeHostRequest(
      {
        actions: [
          { action: "click", element: "Search" },
          {
            action: "type",
            element: "Search",
            text: "hello",
            expectWindow: "Wikipedia - Edge",
            expectDigest: "deadbeef",
          },
        ],
      },
      readyState({ confirmCategories: [] }),
      actuator,
    );
    expect(result.ok).toBe(false);
    expect(result.batchStopped?.reason).toMatch(/digest changed/);
    expect(result.completed.length).toBeLessThan(2);
  });

  test("scrolls a page from direction alone, at the middle of the screenshot", async () => {
    expect(parseHostRequest({ action: "scroll", direction: "down", delta: 400 })).toEqual({
      ok: true,
      request: { action: "scroll", direction: "down", delta: 400 },
    });
    expect(parseHostRequest({ action: "scroll" })).toEqual({
      ok: true,
      request: { action: "scroll", direction: "down" },
    });
    const moves: Array<{ x: number; y: number }> = [];
    const wheels: Array<{ dx: number; dy: number }> = [];
    const result = await executeHostRequest(
      { action: "scroll", direction: "down", delta: 400 },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "dip",
        mouseSpeed: "instant",
        confirmCategories: [],
      }),
      fakeActuator({
        move: async (path) => {
          const last = path[path.length - 1];
          if (last) moves.push({ x: last.x, y: last.y });
        },
        scroll: async (dx, dy) => {
          wheels.push({ dx, dy });
        },
        capture: async (display) => ({ ...shot(display), hash: `scrolled-${wheels.length}` }),
        scrollPanes: async () => [
          { id: "page", name: "Page", role: "Document", x: 0, y: 0, w: 1280, h: 720, verticalPercent: wheels.length * 20, verticalViewSize: 25 },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.error).toBeUndefined();
    expect(moves).toEqual([{ x: 640, y: 360 }]);
    expect(wheels).toEqual([{ dx: 0, dy: -400 }]);
    expect(result.verified).toBe(true);
  });

  test("refuses a click whose point is outside the screenshot", async () => {
    const clicks: number[] = [];
    const result = await executeHostRequest(
      { action: "click", x: 250, y: 1576 },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "dip",
        mouseSpeed: "instant",
        confirmCategories: [],
      }),
      fakeActuator({
        button: async (_button, count) => void clicks.push(count),
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("outside the screenshot");
    expect(result.error).toContain("Scroll until it is visible");
    expect(clicks).toEqual([]);
  });

  test("scrolls a named control into view before clicking it", async () => {
    let postsY = 1600;
    const clicks: number[] = [];
    const wheels: number[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Posts" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        confirmCategories: [],
      }),
      fakeActuator({
        elements: async () => [
          {
            name: "Posts",
            role: "Hyperlink",
            scope: "window",
            x: 200,
            y: postsY,
            w: 80,
            h: 24,
            enabled: true,
          },
        ],
        scroll: async (_dx, dy) => {
          wheels.push(dy);
          postsY = 400;
        },
        button: async (_button, count) => void clicks.push(count),
        capture: async (display) => ({ ...shot(display), hash: `revealed-${wheels.length}` }),
      }),
    );
    expect(result.ok).toBe(true);
    expect(wheels.length).toBeGreaterThan(0);
    expect(clicks).toEqual([1]);
    expect(result.summary).toContain('bring "Posts" into view');
    expect(result.summary).toContain('Clicked "Posts"');
  });

  test("scrolls an off-screen mark into view before clicking it", async () => {
    let postsY = 1600;
    const clicks: number[] = [];
    const wheels: number[] = [];
    const result = await executeHostRequest(
      { action: "click", mark: 3, element: "Posts" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        confirmCategories: [],
        marks: {
          list: [{ id: 3, name: "Posts", source: "uia", x: 250, y: 1576 }],
          generation: 1,
        },
        captureGeneration: 1,
      }),
      fakeActuator({
        elements: async () => [
          {
            name: "Posts",
            role: "Hyperlink",
            scope: "window",
            x: 200,
            y: postsY,
            w: 80,
            h: 24,
            enabled: true,
          },
        ],
        scroll: async (_dx, dy) => {
          wheels.push(dy);
          postsY = 400;
        },
        button: async (_button, count) => void clicks.push(count),
        capture: async (display) => ({ ...shot(display), hash: `revealed-mark-${wheels.length}` }),
      }),
    );
    expect(result.ok).toBe(true);
    expect(wheels.length).toBeGreaterThan(0);
    expect(clicks).toEqual([1]);
    expect(result.summary).toContain('bring "Posts" into view');
    expect(result.summary).toContain('Clicked "Posts"');
    expect(result.summary).not.toContain("1576");
  });

  test("does not click a named control that stays below the screenshot", async () => {
    const clicks: number[] = [];
    const result = await executeHostRequest(
      { action: "click", element: "Posts" },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "physical",
        mouseSpeed: "instant",
        confirmCategories: [],
      }),
      fakeActuator({
        elements: async () => [
          {
            name: "Posts",
            role: "Hyperlink",
            scope: "window",
            x: 200,
            y: 1600,
            w: 80,
            h: 24,
            enabled: true,
          },
        ],
        button: async (_button, count) => void clicks.push(count),
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("outside the screenshot");
    expect(clicks).toEqual([]);
  });

  test("refuses a made-up window id", async () => {
    const result = await executeHostRequest(
      { action: "focus", windowId: "1" },
      readyState({ confirmCategories: [] }),
      fakeActuator({
        windows: async () => [{ id: "42", title: "Wikipedia - Microsoft Edge", app: "msedge" }],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain('No window "1"');
    expect(result.error).toContain("42:Wikipedia - Microsoft Edge");
  });

  test("verifies typing, focus, drag and window-opening runs from their intended effect", async () => {
    const base = {
      frame: frameFor(primary, 1280, 720),
      hash: "before",
      pointerSpace: "physical" as const,
      mouseSpeed: "fast" as const,
      confirmCategories: [],
    };
    let value = "Draft";
    const field = () => [
      {
        name: "Title",
        role: "Edit",
        scope: "window" as const,
        x: 100,
        y: 100,
        w: 300,
        h: 30,
        enabled: true,
        value,
      },
    ];
    const typed = await executeHostRequest(
      { action: "type", element: "Title", text: "Quarterly plan" },
      readyState(base),
      fakeActuator({
        elements: async () => field(),
        typeText: async (text) => {
          value = `${value}${text}`;
        },
        capture: async (display) => ({ ...shot(display), hash: "after", rawElements: field() }),
      }),
    );
    expect(typed.verified).toBe(true);

    let front = "Notes";
    const focused = await executeHostRequest(
      { action: "focus", windowId: "2" },
      readyState(base),
      fakeActuator({
        windows: async () => [
          { id: "1", title: "Notes", app: "notes" },
          { id: "2", title: "Calendar", app: "calendar" },
        ],
        frontWindow: async () => front,
        focusWindow: async () => {
          front = "Calendar";
        },
      }),
    );
    expect(focused.verified).toBe(true);

    const order: string[] = [];
    let dropped = false;
    const dragged = await executeHostRequest(
      { action: "drag", x: 200, y: 200, toX: 600, toY: 400 },
      readyState(base),
      fakeActuator({
        move: async () => void order.push("move"),
        drag: async () => {
          order.push("drag");
          dropped = true;
        },
        elements: async () => [
          control("report.pdf", "ListItem", dropped ? 900 : 300, dropped ? 600 : 300),
        ],
        capture: async (display) => ({ ...shot(display), hash: "after" }),
      }),
    );
    expect(order).toEqual(["move", "drag"]);
    expect(dragged.verified).toBe(true);

    let opened = false;
    const ran = await executeHostRequest(
      { action: "run", command: "Start-Process calc" },
      readyState(base),
      fakeActuator({
        runCommand: async () => {
          opened = true;
          return { exitCode: 0, output: "", timedOut: false };
        },
        frontWindow: async () => (opened ? "Calculator" : "Notes"),
      }),
    );
    expect(ran.verified).toBe(true);
  });

  test("a scroll mark only chooses where the wheel turns", async () => {
    const wheels: Array<{ dx: number; dy: number }> = [];
    const result = await executeHostRequest(
      { action: "scroll", direction: "down", mark: 4 },
      readyState({
        frame: frameFor(primary, 1280, 720),
        pointerSpace: "dip",
        mouseSpeed: "instant",
        confirmCategories: [],
        marks: {
          list: [{ id: 4, name: "Feed", source: "uia", x: 500, y: 420 }],
          generation: 1,
        },
        captureGeneration: 1,
      }),
      fakeActuator({
        scroll: async (dx, dy) => {
          wheels.push({ dx, dy });
        },
        capture: async (display) => ({ ...shot(display), hash: "after-mark-scroll" }),
      }),
    );
    expect(result.ok).toBe(true);
    expect(wheels).toEqual([{ dx: 0, dy: -480 }]);
  });
});

describe("host action verification", () => {
  const state = (patch: Partial<HostExecState> = {}) =>
    readyState({
      frame: frameFor(primary, 1280, 720),
      hash: "before",
      pointerSpace: "physical",
      mouseSpeed: "instant",
      confirmCategories: [],
      ...patch,
    });
  const rows = () => [
    control("INV-084", "DataItem", 300, 300),
    control("View", "Button", 900, 300),
    control("INV-085", "DataItem", 300, 450),
    control("View", "Button", 900, 450),
  ];
  const openRow = async (after: () => HostElement[], request: Record<string, unknown>) => {
    let clicked = false;
    return executeHostRequest(
      request,
      state(),
      fakeActuator({
        button: async () => {
          clicked = true;
        },
        elements: async () => (clicked ? after() : rows()),
        capture: async (display) => ({ ...shot(display), hash: clicked ? "after" : "before" }),
      }),
    );
  };

  test("verifies opening a row only when the intended record is in the opened view", async () => {
    const opened = await openRow(
      () => [control("Invoice INV-085", "Text", 600, 200), control("Back", "Button", 200, 100)],
      { action: "click", element: "INV-085" },
    );
    expect(opened.verified).toBe(true);

    const wrong = await openRow(
      () => [control("Invoice INV-084", "Text", 600, 200), control("Back", "Button", 200, 100)],
      { action: "click", element: "INV-085" },
    );
    expect(wrong.ok).toBe(true);
    expect(wrong.verified).toBe(false);

    const repaint = await openRow(() => [...rows(), control("Filters", "Pane", 1500, 600)], {
      action: "click",
      element: "INV-085",
    });
    expect(repaint.verified).toBe(false);

    const wrongPanel = await openRow(
      () => [...rows(), control("Invoice INV-084", "Text", 1500, 700)],
      { action: "click", x: 600, y: 300 },
    );
    expect(wrongPanel.verified).toBe(false);

    const unreadable = await openRow(() => [control("Details", "Text", 600, 200)], {
      action: "click",
      element: "INV-085",
    });
    expect(unreadable.verified).toBe(false);

    const unknown = await openRow(() => [control("Details", "Text", 600, 200)], {
      action: "open_row",
      x: 100,
      y: 50,
    });
    expect(unknown.verified).toBe(false);

    expect(
      verifyOpenRow({
        recordId: "INV-08",
        before: { elements: rows() },
        after: { elements: [control("Invoice INV-085", "Text", 600, 200)] },
      }).verified,
    ).toBe(false);
  });

  const typeInto = async (
    request: Record<string, unknown>,
    land: (before: string, text: string) => string,
    initial = "Draft",
  ) => {
    let value = initial;
    const keys: string[][] = [];
    const result = await executeHostRequest(
      { action: "type", element: "Notes", ...request },
      state(),
      fakeActuator({
        elements: async () => [{ ...control("Notes", "Edit", 400, 300), value }],
        key: async (tokens) => void keys.push(tokens),
        typeText: async (text) => {
          value = land(value, text);
        },
        capture: async (display) => ({ ...shot(display), hash: "after", screenText: value }),
      }),
    );
    return { result, keys };
  };

  test("verifies an append only when the original text is kept before the new suffix", async () => {
    const suffix = " INV-085 · $7 due 9 May";
    const good = await typeInto({ typeMode: "append", text: suffix }, (b, t) => b + t);
    expect(good.result.verified).toBe(true);
    expect(good.keys).toEqual([["ctrl", "end"]]);

    const lost = await typeInto({ typeMode: "append", text: suffix }, (_b, t) => t);
    expect(lost.result.verified).toBe(false);

    const front = await typeInto({ typeMode: "append", text: suffix }, (b, t) => t + b);
    expect(front.result.verified).toBe(false);
  });

  test("reads back the inserted range and tells append apart from replace", async () => {
    const inserted = verifyTypedRange({ before: "ab", after: "aXb", text: "X" });
    expect(inserted).toMatchObject({ verified: true, mode: "insert", range: { start: 1, end: 2 } });
    expect(verifyTypedRange({ before: "ab", after: "X", text: "X" }).verified).toBe(false);
    expect(
      verifyTypedRange({ before: "ab", after: "X", text: "X", mode: "replace" }).verified,
    ).toBe(true);
    expect(
      verifyTypedRange({ before: "ab", after: "abX", text: "X", mode: "replace" }).verified,
    ).toBe(false);
    expect(
      verifyTypedRange({
        before: "Draft",
        after: "Draft line two",
        text: "\nline two",
        uiaValue: true,
      }).verified,
    ).toBe(true);
    const long = "x".repeat(80);
    expect(
      verifyTypedRange({ before: long, after: long, text: "more", uiaValue: true }).verified,
    ).toBe(false);

    const replaced = await typeInto({ typeMode: "replace", text: "New" }, (_b, t) => t);
    expect(replaced.result.verified).toBe(true);
    expect(replaced.keys).toEqual([["ctrl", "a"]]);
  });

  test("does not verify typing from screen text alone", async () => {
    let typed = "";
    const result = await executeHostRequest(
      { action: "type", element: "Notes", text: "Quarterly plan" },
      state({ marks: { list: [{ id: 1, name: "Notes", source: "uia", x: 100, y: 100 }] } }),
      fakeActuator({
        elements: async () => [control("Notes", "Document", 400, 300)],
        typeText: async (text) => {
          typed = text;
        },
        capture: async (display) => ({
          ...shot(display),
          hash: "after",
          screenText: `Notes ${typed}`,
          marks: [{ id: 1, name: typed, source: "ocr", x: 100, y: 100 }],
        }),
      }),
    );
    expect(typed).toBe("Quarterly plan");
    expect(result.verified).toBe(false);

    let value = "Draft";
    const full = await executeHostRequest(
      { action: "append", text: "\nINV-085" },
      state(),
      fakeActuator({
        readField: async () => ({ id: "draft", name: "Editor", value }),
        typeText: async (text) => {
          value += text;
        },
      }),
    );
    expect(full.verified).toBe(true);
  });

  test("verifies a drag only when the item reaches the destination", async () => {
    const drag = async (after: HostElement[], extra: Record<string, unknown> = {}) => {
      let done = false;
      return executeHostRequest(
        { action: "drag", x: 200, y: 200, toX: 600, toY: 400, ...extra },
        state(),
        fakeActuator({
          drag: async () => {
            done = true;
          },
          elements: async () => (done ? after : [control("report.pdf", "ListItem", 300, 300)]),
          capture: async (display) => ({ ...shot(display), hash: done ? "after" : "before" }),
        }),
      );
    };
    const source = control("report.pdf", "ListItem", 300, 300);
    const landed = control("report.pdf", "ListItem", 900, 600);
    expect((await drag([source, control("Clock", "Text", 900, 600)])).verified).toBe(false);
    expect((await drag([control("report.pdf", "ListItem", 400, 350)])).verified).toBe(false);
    expect((await drag([landed], { dragMode: "move" })).verified).toBe(true);
    expect((await drag([source, landed], { dragMode: "copy" })).verified).toBe(true);
    expect((await drag([source, landed], { dragMode: "move" })).verified).toBe(false);
    expect(
      verifyDragDrop({
        before: [source, landed],
        after: [source, landed],
        source: { x: 300, y: 300 },
        destination: { x: 900, y: 600 },
      }).verified,
    ).toBe(false);
  });

  test("rejects a second execution of the same actionId", () => {
    const ledger = createHostActionLedger();
    expect(rejectDuplicateHostAction(ledger, "act-1")).toMatchObject({
      ok: true,
      record: { status: "pending" },
    });
    rememberHostAction(ledger, "act-1", "issued");
    expect(rejectDuplicateHostAction(ledger, "act-1")).toMatchObject({
      ok: false,
      duplicate: true,
      record: { status: "issued" },
    });
    rememberHostAction(ledger, "act-1", "verified");
    expect(rememberHostAction(ledger, "act-1", "pending").status).toBe("verified");
    expect(rejectDuplicateHostAction(ledger, "act-1").ok).toBe(false);
    expect(rejectDuplicateHostAction(ledger, "act-2").ok).toBe(true);
  });

  test("requires a destination read-back before retrying an uncertain write", async () => {
    const write = {
      reason: "timeout" as const,
      before: "Draft",
      text: " INV-085",
      mode: "append" as const,
    };
    expect(await inspectDestinationBeforeRetry(write)).toMatchObject({
      allowInput: false,
      decision: "inspect",
    });
    expect(
      await inspectDestinationBeforeRetry(write, async () => {
        throw new Error("lost");
      }),
    ).toMatchObject({ allowInput: false, decision: "inspect" });
    expect(await inspectDestinationBeforeRetry(write, "Draft INV-085")).toMatchObject({
      allowInput: false,
      decision: "already_landed",
    });
    expect(await inspectDestinationBeforeRetry(write, async () => "Draft")).toMatchObject({
      allowInput: true,
      decision: "retry",
    });
    expect(await inspectDestinationBeforeRetry(write, "Something else")).toMatchObject({
      allowInput: false,
      decision: "conflict",
    });
  });

  test("does not type an already-landed suffix twice after a lost acknowledgement", async () => {
    let value = "Draft";
    let writes = 0;
    const uncertainWrite = { pending: null };
    const actuator = fakeActuator({
      readField: async () => ({ id: "draft", name: "Editor", value }),
      typeText: async (text) => {
        writes += 1;
        value += text;
        throw new Error("timed out");
      },
    });
    const request = { action: "type", typeMode: "append", text: " INV-085" };
    const first = await executeHostRequest(request, state({ uncertainWrite }), actuator);
    expect(first.ok).toBe(false);
    expect(uncertainWrite.pending).not.toBeNull();
    const second = await executeHostRequest(request, state({ uncertainWrite }), actuator);
    expect(second.verified).toBe(true);
    expect(writes).toBe(1);
    expect(value).toBe("Draft INV-085");
  });
});

function control(name: string, role: string, cx: number, cy: number): HostElement {
  return { name, role, scope: "window", x: cx - 60, y: cy - 15, w: 120, h: 30, enabled: true };
}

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
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    ...patch,
  };
}
