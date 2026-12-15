/**
 * Master-bot session on the user's computer.
 * Opt-in, kill switch, overlay, and input all live in the main process.
 * The screen is never captured unless host control is on.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  screen,
  systemPreferences,
} from "electron";
import {
  CONFIRM_CATEGORIES,
  type ConfirmCategory,
  DEFAULT_CONFIRM_CATEGORIES,
  type HostDisplay,
  type HostExecState,
  type HostFrame,
  type HostLogEntry,
  type HostPhase,
  KILL_SHORTCUT,
  type MouseSpeed,
  buildHostLogEntry,
  describeHostAction,
  HOST_TAKEOVER_GRACE_MS,
  armHostGrace,
  detectUserClick,
  detectUserKey,
  detectUserMouse,
  shouldAutoResumeHostPause,
  downscaleSize,
  executeHostRequest,
  frameSample,
  initialKillSwitch,
  reduceKillSwitch,
} from "./host-computer";
import { createHostDriver } from "./host-driver";

export interface HostPublicState {
  optedIn: boolean;
  mouseSpeed: MouseSpeed;
  confirmCategories: ConfirmCategory[];
  masterBotId: string | null;
  machineId: string;
  phase: HostPhase;
  action: string;
  runId: string;
  agentId: string;
  shortcut: string;
  helper: "off" | "starting" | "running" | "failed" | "unknown";
  helperError?: string;
  gateway: "offline" | "pending" | "accepted" | "rejected";
  gatewayDetail?: string;
}

interface StoredSettings {
  optedIn: boolean;
  mouseSpeed: MouseSpeed;
  confirmCategories: ConfirmCategory[];
  masterBotId: string | null;
  machineId: string;
}

interface HostComputerRequest {
  type: "hostComputerRequest";
  agentId?: string;
  runId?: string;
  actionId?: string;
  machineId?: string;
  args?: Record<string, unknown>;
  approved?: boolean;
  approvedCategory?: string;
}

const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}
#border{position:fixed;inset:0;border:2px solid rgba(242,139,130,.92);box-shadow:inset 0 0 0 1px rgba(255,255,255,.28), inset 0 0 28px rgba(242,139,130,.16);pointer-events:none}
#ghost{position:absolute;width:28px;height:28px;margin:-16px 0 0 -16px;border:1px solid rgba(255,255,255,.55);border-radius:50%;background:rgba(242,139,130,.32);box-shadow:0 0 0 6px rgba(242,139,130,.16), inset 0 1px 0 rgba(255,255,255,.45);display:none}
</style></head><body><div id="border"></div><div id="ghost"></div>
<script>
window.hostOverlay = function (state) {
  var ghost = document.getElementById("ghost");
  if (!ghost) return;
  if (!state || !state.show) { ghost.style.display = "none"; return; }
  ghost.style.display = "block";
  ghost.style.left = state.x + "px";
  ghost.style.top = state.y + "px";
};
</script></body></html>`;

const CHIP_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;font:13px/1.3 "Segoe UI",sans-serif;color:#f4f4f5}
.chip{display:flex;align-items:center;gap:10px;height:40px;padding:0 10px 0 14px;border-radius:999px;background:rgba(22,24,30,.72);border:1px solid rgba(255,255,255,.28);box-shadow:0 10px 28px rgba(6,10,20,.35), inset 0 1px 0 rgba(255,255,255,.38);backdrop-filter:blur(18px)}
strong{font-weight:650}
span{max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.9}
button{border:0;border-radius:999px;padding:6px 10px;font:inherit;font-weight:650;cursor:pointer}
.stop{background:#f28b82;color:#2a1210}
.resume{background:rgba(255,255,255,.16);color:#f4f4f5;border:1px solid rgba(255,255,255,.28)}
</style></head><body><div class="chip"><strong id="title">Master bot</strong><span id="action"></span><button id="resume" class="resume" type="button" hidden>Resume</button><button id="stop" class="stop" type="button">Stop</button></div>
<script>
var resume = document.getElementById("resume");
var stop = document.getElementById("stop");
stop.addEventListener("click", function () { hostChip.stop(); });
resume.addEventListener("click", function () { hostChip.resume(); });
window.hostChipState = function (state) {
  document.getElementById("action").textContent = state.action || "";
  resume.hidden = !state.paused;
  document.getElementById("title").textContent = state.paused ? "Paused" : "Controlling this PC";
};
</script></body></html>`;

export interface HostSession {
  start(): void;
  publishState(): void;
  onGatewayFrame(frame: { type?: string }): void;
  onRunFinished(runId: string): void;
  destroy(): void;
}

export function createHostSession(options: {
  userData: string;
  sendGateway: (frame: unknown) => boolean;
  broadcast: (channel: string, payload: unknown) => void;
}): HostSession {
  const settingsPath = join(options.userData, "host-control.json");
  const settings = readSettings(settingsPath);
  const driver = createHostDriver(join(options.userData, "host-helper"));
  let phase: HostPhase = settings.optedIn ? "idle" : "off";
  let helper: HostPublicState["helper"] = settings.optedIn ? "unknown" : "off";
  let helperError = "";
  let gatewayLink: HostPublicState["gateway"] = "offline";
  let gatewayDetail = "";
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let action = "";
  let runId = "";
  let agentId = "";
  let halted = false;
  let pendingUser: "mouse" | "key" | null = null;
  let frame: HostFrame | null = null;
  let hash: string | null = null;
  let commanded = { x: 0, y: 0 };
  let commandedAt = 0;
  let previousCursor = { x: 0, y: 0 };
  let botTypedAt = 0;
  let botClickedAt = 0;
  let graceUntil = 0;
  let lastInputAt = 0;
  /** Stop and the kill switch hold the pause. A mouse takeover does not. */
  let pauseHeld = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let killState = reduceKillSwitch(initialKillSwitch(), {
    type: "session",
    session: phase,
  }).state;
  const log: HostLogEntry[] = readLog(join(options.userData, "host-actions.json"));
  const overlays = new Map<string, BrowserWindow>();
  let chip: BrowserWindow | null = null;
  const chipPreload = join(__dirname, "host-preload.js");

  driver.onUser((kind) => {
    const now = Date.now();
    if (kind === "key") {
      if (!detectUserKey({ at: now, botTypedAt, graceUntil })) return;
      if (phase === "controlling") takeover("key");
      else if (phase === "paused") lastInputAt = now;
      return;
    }
    if (kind !== "click") return;
    if (!detectUserClick({ at: now, botClickedAt, graceUntil })) return;
    if (phase === "controlling") takeover("mouse");
    else if (phase === "paused") lastInputAt = now;
  });

  function state(): HostPublicState {
    return {
      optedIn: settings.optedIn,
      mouseSpeed: settings.mouseSpeed,
      confirmCategories: settings.confirmCategories,
      masterBotId: settings.masterBotId,
      machineId: settings.machineId,
      phase,
      action,
      runId,
      agentId,
      shortcut: process.platform === "darwin" ? "⌘⌥⇧K" : "Ctrl+Alt+Shift+K",
      helper,
      ...(helperError ? { helperError } : {}),
      gateway: gatewayLink,
      ...(gatewayDetail ? { gatewayDetail } : {}),
    };
  }

  function emitStatus(): void {
    options.broadcast("host:status", state());
  }

  function persist(): void {
    writeFileSync(settingsPath, JSON.stringify(settings));
  }

  function extendGrace(now = Date.now()): void {
    graceUntil = Math.max(graceUntil, armHostGrace(now, HOST_TAKEOVER_GRACE_MS));
  }

  function setPhase(next: HostPhase): void {
    if (next === "controlling" && phase !== "controlling") extendGrace();
    phase = next;
    killState = reduceKillSwitch(killState, { type: "session", session: next }).state;
    if (next === "controlling") {
      registerEscape();
      startPoll();
      showChrome();
    } else if (next === "paused") {
      unregisterEscape();
      startPoll();
      showChrome();
    } else {
      unregisterEscape();
      stopPoll();
      hideChrome();
      action = "";
    }
    paintChip();
    emitStatus();
  }

  async function refreshHelper(): Promise<void> {
    if (!settings.optedIn) {
      helper = "off";
      helperError = "";
      driver.stop();
      return;
    }
    if (helper !== "running") helper = "starting";
    try {
      await driver.probe();
      helper = "running";
      helperError = "";
    } catch (error) {
      helper = "failed";
      helperError = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      console.warn("[host] helper failed", helperError);
    }
  }

  function publishState(): void {
    const sent = options.sendGateway({
      type: "hostControlState",
      enabled: settings.optedIn,
      masterBotId: settings.masterBotId,
      machineId: settings.machineId,
      mouseSpeed: settings.mouseSpeed,
      helper,
      helperError,
      updatedAt: Date.now(),
    });
    gatewayLink = sent ? (gatewayLink === "accepted" ? "accepted" : "pending") : "offline";
    if (!sent) gatewayDetail = "The desktop socket is not open.";
    emitStatus();
  }

  function registerKillShortcut(): void {
    if (!settings.optedIn) {
      if (globalShortcut.isRegistered(KILL_SHORTCUT)) globalShortcut.unregister(KILL_SHORTCUT);
      return;
    }
    if (globalShortcut.isRegistered(KILL_SHORTCUT)) return;
    globalShortcut.register(KILL_SHORTCUT, () => {
      const next = reduceKillSwitch(killState, { type: "shortcut" });
      killState = next.state;
      if (next.kill) stopSession();
    });
  }

  function registerEscape(): void {
    if (globalShortcut.isRegistered("Escape")) return;
    globalShortcut.register("Escape", () => {
      const next = reduceKillSwitch(killState, { type: "escape", at: Date.now() });
      killState = next.state;
      if (next.kill) stopSession();
    });
  }

  function unregisterEscape(): void {
    if (globalShortcut.isRegistered("Escape")) globalShortcut.unregister("Escape");
  }

  function showChrome(): void {
    const displays = listDisplays();
    const seen = new Set<string>();
    for (const display of displays) {
      seen.add(display.id);
      const existing = overlays.get(display.id);
      if (existing && !existing.isDestroyed()) {
        existing.setBounds({
          x: display.dipX,
          y: display.dipY,
          width: Math.max(1, display.dipWidth),
          height: Math.max(1, display.dipHeight),
        });
        if (!existing.isVisible()) existing.showInactive();
        continue;
      }
      const win = new BrowserWindow({
        x: display.dipX,
        y: display.dipY,
        width: Math.max(1, display.dipWidth),
        height: Math.max(1, display.dipHeight),
        frame: false,
        transparent: true,
        focusable: false,
        skipTaskbar: true,
        hasShadow: false,
        resizable: false,
        movable: false,
        show: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
      });
      win.setIgnoreMouseEvents(true);
      win.setAlwaysOnTop(true, "screen-saver");
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_HTML)}`);
      win.once("ready-to-show", () => win.showInactive());
      overlays.set(display.id, win);
    }
    for (const [id, win] of overlays) {
      if (seen.has(id)) continue;
      if (!win.isDestroyed()) win.close();
      overlays.delete(id);
    }
    ensureChip(displays);
    paintChip();
  }

  function ensureChip(displays: HostDisplay[]): void {
    const primary = displays.find((display) => display.primary) ?? displays[0];
    if (!primary) return;
    const width = 460;
    const height = 48;
    const x = Math.round(primary.dipX + (primary.dipWidth - width) / 2);
    const y = Math.round(primary.dipY + primary.dipHeight - height - 28);
    if (chip && !chip.isDestroyed()) {
      chip.setBounds({ x, y, width, height });
      if (!chip.isVisible()) chip.showInactive();
      return;
    }
    chip = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        preload: chipPreload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    chip.setAlwaysOnTop(true, "screen-saver");
    void chip.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CHIP_HTML)}`);
    chip.once("ready-to-show", () => {
      chip?.showInactive();
      paintChip();
    });
  }

  function hideChrome(): void {
    for (const win of overlays.values()) {
      if (!win.isDestroyed()) win.hide();
    }
    if (chip && !chip.isDestroyed()) chip.hide();
  }

  function paintChip(): void {
    const payload = JSON.stringify({
      action,
      paused: phase === "paused",
    });
    if (chip && !chip.isDestroyed()) {
      void chip.webContents
        .executeJavaScript(`window.hostChipState && window.hostChipState(${payload})`)
        .catch(() => undefined);
    }
  }

  function showGhost(dipX: number, dipY: number): void {
    for (const display of listDisplays()) {
      const win = overlays.get(display.id);
      if (!win || win.isDestroyed()) continue;
      const localX = dipX - display.dipX;
      const localY = dipY - display.dipY;
      const show =
        localX >= 0 && localY >= 0 && localX <= display.dipWidth && localY <= display.dipHeight;
      const payload = JSON.stringify({ show, x: localX, y: localY });
      void win.webContents
        .executeJavaScript(`window.hostOverlay && window.hostOverlay(${payload})`)
        .catch(() => undefined);
    }
  }

  function startPoll(): void {
    if (pollTimer) return;
    const cursor = screen.getCursorScreenPoint();
    previousCursor = { x: cursor.x, y: cursor.y };
    pollTimer = setInterval(() => {
      const current = screen.getCursorScreenPoint();
      const now = Date.now();
      const point = { x: current.x, y: current.y };
      const moved = detectUserMouse({
        previous: previousCursor,
        current: point,
        commanded,
        commandedAt,
        now,
        graceUntil,
      });
      previousCursor = point;
      if (phase === "controlling") {
        if (moved) takeover("mouse");
        return;
      }
      if (phase !== "paused" || pauseHeld) return;
      if (moved) lastInputAt = now;
      if (shouldAutoResumeHostPause({ held: pauseHeld, lastInputAt, now })) resumeSession();
    }, 50);
  }

  function stopPoll(): void {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function takeover(kind: "mouse" | "key"): void {
    if (phase !== "controlling" || pauseHeld) return;
    if (Date.now() < graceUntil) return;
    lastInputAt = Date.now();
    pendingUser = kind;
    action = kind === "key" ? "Paused — you typed" : "Paused — you moved the mouse";
    setPhase("paused");
    if (runId && agentId) {
      options.sendGateway({ type: "pause", agentId, runId });
    }
  }

  function stopSession(): void {
    halted = true;
    pauseHeld = true;
    pendingUser = null;
    const stoppingRun = runId;
    const stoppingAgent = agentId;
    driver.stop();
    setPhase(settings.optedIn ? "idle" : "off");
    if (stoppingRun && stoppingAgent) {
      options.sendGateway({ type: "interrupt", agentId: stoppingAgent, runId: stoppingRun });
    }
    killState = reduceKillSwitch(killState, { type: "reset" }).state;
  }

  function resumeSession(): void {
    if (!settings.optedIn || phase !== "paused") return;
    halted = false;
    pauseHeld = false;
    pendingUser = null;
    extendGrace();
    setPhase("controlling");
    if (runId && agentId) options.sendGateway({ type: "resume", agentId, runId });
  }

  function remember(entry: HostLogEntry): void {
    log.unshift(entry);
    if (log.length > 200) log.length = 200;
    options.broadcast("host:log", log.slice(0, 50));
    try {
      writeFileSync(join(options.userData, "host-actions.json"), JSON.stringify(log.slice(0, 200)));
    } catch (error) {
      console.warn("[host] could not save the action log", error);
    }
  }

  async function capture(display: HostDisplay) {
    if (!settings.optedIn)
      throw new Error("Host control is off, so this computer's screen was not captured.");
    const physicalW = Math.max(1, Math.round(display.dipWidth * (display.scaleFactor || 1)));
    const physicalH = Math.max(1, Math.round(display.dipHeight * (display.scaleFactor || 1)));
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: physicalW, height: physicalH },
      fetchWindowIcons: false,
    });
    const source =
      sources.find((item) => item.display_id === display.id) ??
      sources[display.index] ??
      sources[0];
    if (!source || source.thumbnail.isEmpty()) throw new Error("screen capture is unavailable");
    const size = source.thumbnail.getSize();
    const scaled = downscaleSize(size.width, size.height);
    const resized =
      scaled.width === size.width && scaled.height === size.height
        ? source.thumbnail
        : source.thumbnail.resize({ width: scaled.width, height: scaled.height, quality: "good" });
    let quality = 60;
    let jpeg = resized.toJPEG(quality);
    while (jpeg.length > 140_000 && quality > 28) {
      quality -= 8;
      jpeg = resized.toJPEG(quality);
    }
    const thumb = resized.resize({ width: 220, quality: "good" }).toJPEG(36);
    return { jpeg, thumb, width: scaled.width, height: scaled.height };
  }

  async function handle(request: HostComputerRequest): Promise<void> {
    if (!request.runId || !request.actionId || !request.agentId) return;
    if (request.machineId && request.machineId !== settings.machineId) return;
    if (request.agentId !== settings.masterBotId) return;
    const args = request.args ?? {};
    action = describeHostAction(String(args.action ?? "screenshot"), args);
    runId = request.runId;
    agentId = request.agentId;
    if (phase === "idle" || phase === "off") pauseHeld = false;
    if (settings.optedIn && phase !== "paused") setPhase("controlling");
    else emitStatus();
    options.sendGateway({
      type: "hostComputerProgress",
      agentId: request.agentId,
      runId: request.runId,
      actionId: request.actionId,
      label: action,
    });
    const execState: HostExecState = {
      optedIn: settings.optedIn,
      master: true,
      phase,
      mouseSpeed: settings.mouseSpeed,
      pointerSpace: driver.pointerSpace,
      confirmCategories: settings.confirmCategories,
      approved: request.approved === true,
      ...(isCategory(request.approvedCategory)
        ? { approvedCategory: request.approvedCategory }
        : {}),
      displays: listDisplays(),
      frame,
      hash,
      halted: () => halted,
      pollUser: () => {
        const kind = pendingUser;
        pendingUser = null;
        return kind;
      },
    };
    let thumbnail = "";
    const result = await executeHostRequest(args, execState, {
      capture: async (display) => {
        const shot = await capture(display);
        thumbnail = shot.thumb.toString("base64");
        return {
          jpegBase64: shot.jpeg.toString("base64"),
          width: shot.width,
          height: shot.height,
          hash: frameSample(shot.jpeg),
        };
      },
      pointer: async () => {
        const cursor = screen.getCursorScreenPoint();
        const pointer =
          driver.pointerSpace === "physical" ? screen.dipToScreenPoint(cursor) : cursor;
        return { x: pointer.x, y: pointer.y, dipX: cursor.x, dipY: cursor.y };
      },
      move: async (path, delayMs) => {
        for (const point of path) {
          commanded = { x: point.dipX, y: point.dipY };
          commandedAt = Date.now();
          showGhost(point.dipX, point.dipY);
          await driver.move(point.x, point.y);
          if (delayMs) await sleep(delayMs);
        }
      },
      button: async (button, count) => {
        const now = Date.now();
        botTypedAt = now;
        botClickedAt = now;
        await driver.button(button, count);
      },
      drag: async (path, delayMs) => {
        for (const point of path) {
          commanded = { x: point.dipX, y: point.dipY };
          commandedAt = Date.now();
          showGhost(point.dipX, point.dipY);
        }
        await driver.drag(path.map((point) => ({ x: point.x, y: point.y })));
        if (delayMs) await sleep(Math.min(delayMs, 16));
      },
      scroll: (dx, dy) => driver.scroll(dx, dy),
      typeText: async (text) => {
        botTypedAt = Date.now();
        await driver.typeText(text);
      },
      key: async (tokens) => {
        botTypedAt = Date.now();
        await driver.key(tokens);
      },
      windows: () => driver.windows(),
      frontWindow: () => driver.frontWindow(),
      focusWindow: (id) => driver.focusWindow(id),
      launchApp: (target) => driver.launchApp(target),
    });
    frame = result.frame;
    hash = result.hash;
    if (result.paused) {
      pendingUser = result.takeover ?? "mouse";
      if (phase === "controlling") setPhase("paused");
      options.sendGateway({ type: "pause", agentId: request.agentId, runId: request.runId });
    }
    if (result.stopped) stopSession();
    else if (!result.paused) extendGrace();
    remember(
      buildHostLogEntry({
        at: Date.now(),
        action: String(args.action ?? "host"),
        summary: result.summary,
        ok: result.ok,
        ...(thumbnail ? { thumbnail } : {}),
      }),
    );
    if (thumbnail) {
      options.sendGateway({
        type: "hostComputerProgress",
        agentId: request.agentId,
        runId: request.runId,
        actionId: request.actionId,
        label: result.summary.slice(0, 120),
        thumbnail: thumbnail.slice(0, 48_000),
      });
    }
    const { frame: _frame, hash: _hash, completed, pending, ...payload } = result;
    options.sendGateway({
      type: "hostComputerResult",
      runId: request.runId,
      actionId: request.actionId,
      ok: result.ok,
      result: {
        ...payload,
        ...(pending ? { pending } : {}),
        ...(completed.length ? { completed } : {}),
      },
    });
    halted = false;
  }

  function start(): void {
    registerKillShortcut();
    ipcMain.handle("host:getState", () => state());
    ipcMain.handle("host:getLog", () => log.slice(0, 50));
    ipcMain.handle("host:optIn", async (_event, enabled: unknown) => {
      const on = enabled === true;
      settings.optedIn = on;
      if (on) await promptPermissions();
      if (!on) {
        driver.stop();
        helper = "off";
        helperError = "";
        setPhase("off");
      } else if (phase === "off") setPhase("idle");
      persist();
      registerKillShortcut();
      if (on) await refreshHelper();
      publishState();
      emitStatus();
      return state();
    });
    ipcMain.handle("host:setSpeed", (_event, value: unknown) => {
      if (value === "instant" || value === "fast" || value === "visible") {
        settings.mouseSpeed = value;
        persist();
        publishState();
        emitStatus();
      }
      return state();
    });
    ipcMain.handle("host:setCategories", (_event, value: unknown) => {
      if (Array.isArray(value)) {
        settings.confirmCategories = value.filter(isCategory);
        persist();
        emitStatus();
      }
      return state();
    });
    ipcMain.handle("host:setMaster", (_event, botId: unknown) => {
      settings.masterBotId = typeof botId === "string" && botId ? botId : null;
      persist();
      publishState();
      emitStatus();
      return state();
    });
    ipcMain.handle("host:stop", () => {
      const next = reduceKillSwitch(killState, { type: "stop" });
      killState = next.state;
      if (next.kill || phase === "controlling" || phase === "paused") stopSession();
      return state();
    });
    ipcMain.handle("host:resume", () => {
      resumeSession();
      return state();
    });
    ipcMain.handle("host:retry", async () => {
      if (settings.optedIn) await refreshHelper();
      publishState();
      return state();
    });
    ipcMain.on("host:chip-stop", () => {
      const next = reduceKillSwitch(killState, { type: "stop" });
      killState = next.state;
      stopSession();
    });
    ipcMain.on("host:chip-resume", () => resumeSession());
    screen.on("display-added", () => {
      if (phase === "controlling" || phase === "paused") showChrome();
    });
    screen.on("display-removed", () => {
      if (phase === "controlling" || phase === "paused") showChrome();
    });
    if (settings.optedIn) {
      void refreshHelper().then(() => publishState());
    }
    heartbeat = setInterval(() => {
      void (async () => {
        if (settings.optedIn) await refreshHelper();
        publishState();
      })();
    }, 20_000);
  }

  return {
    start,
    publishState,
    onGatewayFrame: (frameMessage) => {
      if (frameMessage.type === "hostControlAck") {
        const ack = frameMessage as { ok?: boolean; detail?: string };
        gatewayLink = ack.ok === false ? "rejected" : "accepted";
        gatewayDetail = typeof ack.detail === "string" ? ack.detail.slice(0, 300) : "";
        emitStatus();
        return;
      }
      if (frameMessage.type === "hostComputerRequest") {
        void handle(frameMessage as HostComputerRequest).catch((error) => {
          const request = frameMessage as HostComputerRequest;
          const message = error instanceof Error ? error.message : String(error);
          if (request.runId && request.actionId) {
            options.sendGateway({
              type: "hostComputerResult",
              runId: request.runId,
              actionId: request.actionId,
              ok: false,
              result: { ok: false, error: message, summary: message },
            });
          }
        });
        return;
      }
      if (
        (frameMessage.type === "settled" || frameMessage.type === "error") &&
        "runId" in frameMessage &&
        frameMessage.runId === runId
      ) {
        if (phase !== "off") setPhase(settings.optedIn ? "idle" : "off");
      }
    },
    onRunFinished: (finished) => {
      if (finished && finished === runId && phase !== "off")
        setPhase(settings.optedIn ? "idle" : "off");
    },
    destroy: () => {
      if (heartbeat) clearInterval(heartbeat);
      heartbeat = null;
      stopPoll();
      unregisterEscape();
      if (globalShortcut.isRegistered(KILL_SHORTCUT)) globalShortcut.unregister(KILL_SHORTCUT);
      driver.stop();
      for (const win of overlays.values()) {
        if (!win.isDestroyed()) win.close();
      }
      if (chip && !chip.isDestroyed()) chip.close();
    },
  };
}

function listDisplays(): HostDisplay[] {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  return displays.map((display, index) => {
    const origin = screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y });
    return {
      id: String(display.id),
      index,
      primary: display.id === primary.id,
      dipX: display.bounds.x,
      dipY: display.bounds.y,
      dipWidth: display.bounds.width,
      dipHeight: display.bounds.height,
      scaleFactor: display.scaleFactor || 1,
      physicalX: origin.x,
      physicalY: origin.y,
    };
  });
}

async function promptPermissions(): Promise<void> {
  if (process.platform !== "darwin") return;
  try {
    systemPreferences.isTrustedAccessibilityClient(true);
  } catch (error) {
    console.warn("[host] accessibility prompt failed", error);
  }
  try {
    await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 16, height: 16 },
    });
  } catch (error) {
    console.warn("[host] screen recording prompt failed", error);
  }
}

function isCategory(value: unknown): value is ConfirmCategory {
  return typeof value === "string" && (CONFIRM_CATEGORIES as readonly string[]).includes(value);
}

function readSettings(path: string): StoredSettings {
  const fallback: StoredSettings = {
    optedIn: false,
    mouseSpeed: "fast",
    confirmCategories: [...DEFAULT_CONFIRM_CATEGORIES],
    masterBotId: null,
    machineId: cryptoRandom(),
  };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<StoredSettings>;
    return {
      optedIn: parsed.optedIn === true,
      mouseSpeed:
        parsed.mouseSpeed === "instant" || parsed.mouseSpeed === "visible"
          ? parsed.mouseSpeed
          : "fast",
      confirmCategories: Array.isArray(parsed.confirmCategories)
        ? parsed.confirmCategories.filter(isCategory)
        : [...DEFAULT_CONFIRM_CATEGORIES],
      masterBotId: typeof parsed.masterBotId === "string" ? parsed.masterBotId : null,
      machineId:
        typeof parsed.machineId === "string" && parsed.machineId
          ? parsed.machineId
          : fallback.machineId,
    };
  } catch {
    return fallback;
  }
}

function readLog(path: string): HostLogEntry[] {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as HostLogEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 200) : [];
  } catch {
    return [];
  }
}

function cryptoRandom(): string {
  return `machine-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
