/**
 * Master-bot session on the user's computer.
 * Opt-in, kill switch, overlay, and input all live in the main process.
 * The screen is never captured unless host control is on.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, unlink, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  systemPreferences,
} from "electron";
import {
  hostBrowserCdpEnabled,
  inspectHostCdpSensitive,
  looksLikeChromiumWindow,
  tryHostBrowserCdp,
} from "./host-browser-cdp";
import {
  CONFIRM_CATEGORIES,
  type ConfirmCategory,
  DEFAULT_CONFIRM_CATEGORIES,
  HOST_TAKEOVER_GRACE_MS,
  type HostDisplay,
  type HostExecState,
  type HostFrame,
  type HostLogEntry,
  type HostPhase,
  KILL_SHORTCUT,
  type MouseSpeed,
  armHostGrace,
  buildHostLogEntry,
  describeHostAction,
  detectUserClick,
  detectUserKey,
  detectUserMouse,
  downscaleSize,
  executeHostRequest,
  frameSample,
  initialKillSwitch,
  maskHostPasswordRects,
  reduceKillSwitch,
  shouldAutoResumeHostPause,
} from "./host-computer";
import { HOST_FRAME, createHostDriver } from "./host-driver";
import { createIconDetector } from "./host-icons";
import {
  type HostMarkBox,
  type HostMark as PaintedHostMark,
  type ScreenArea,
  mergeMarks,
  paintMarks,
  readScreenText,
  screenFingerprint,
  withoutOverlayText,
} from "./host-marks";

export interface HostPublicState {
  optedIn: boolean;
  mouseSpeed: MouseSpeed;
  confirmCategories: ConfirmCategory[];
  masterBotId: string | null;
  machineId: string;
  executionMode: "sandbox" | "protected_pc";
  policyRules: Array<{
    id?: string;
    effect: "allow" | "deny";
    tier?: 0 | 1 | 2 | 3;
    app?: string;
    domain?: string;
    action?: string;
    tool?: string;
    expiresAt?: string;
  }>;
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
  executionMode: "sandbox" | "protected_pc";
  policyRules: HostPublicState["policyRules"];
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
  inspectForegroundWindow(): Promise<{
    title: string;
    app: string;
    pid?: number;
    masterBotId: string | null;
  }>;
  onGatewayFrame(frame: { type?: string }): void;
  onRunFinished(runId: string): void;
  destroy(): void;
}

export function createHostSession(options: {
  userData: string;
  getMainWindow?: () => BrowserWindow | null;
  sendGateway: (frame: unknown) => boolean;
  broadcast: (channel: string, payload: unknown) => void;
}): HostSession {
  const settingsPath = join(options.userData, "host-control.json");
  const settings = readSettings(settingsPath);
  const driver = createHostDriver(join(options.userData, "host-helper"), process.pid);
  const icons = createIconDetector(options.userData);
  const markDir = join(options.userData, "host-marks");
  let minimizedMainForRun = false;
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
  const recentClicks: { last: { x: number; y: number; at: number; name: string } | null } = {
    last: null,
  };
  const screenMarks: { list: PaintedHostMark[]; generation?: number } = {
    list: [],
  };
  let captureGeneration = 0;
  let lastPerception: {
    key: string;
    at: number;
    value: Awaited<ReturnType<typeof labelScreen>>;
  } | null = null;
  let lastEncoded: {
    hash: string;
    jpeg: Buffer;
    thumb: Buffer;
    width: number;
    height: number;
    marks: PaintedHostMark[];
    rawElements?: import("./host-computer").HostElement[];
    screenText?: string;
    frontWindow?: string;
  } | null = null;
  let grabFailures = 0;
  let ghost: { x: number; y: number } | null = null;
  let cachedElements: {
    items: import("./host-computer").HostElement[];
    at: number;
    front: string;
    digest: string;
  } | null = null;
  const uiaElementHashes = new Map<string, string>();
  const hashUiaItem = (item: import("./host-computer").HostElement) => {
    const raw = [
      item.role,
      item.name,
      item.x,
      item.y,
      item.w,
      item.h,
      item.enabled === false ? "0" : "1",
      item.value ?? "",
      item.toggleState ?? "",
    ].join("|");
    return createHash("sha256").update(raw).digest("hex").slice(0, 16);
  };
  const uiaDigest = (items: import("./host-computer").HostElement[]) => {
    const hashes = items.map((item) => {
      const hash = hashUiaItem(item);
      if (!uiaElementHashes.has(hash)) {
        uiaElementHashes.set(
          hash,
          `${item.role}|${item.name}|${item.x}|${item.y}|${item.w}|${item.h}|${item.value ?? ""}`,
        );
      }
      return hash;
    });
    for (const hash of [...uiaElementHashes.keys()]) {
      if (!hashes.includes(hash)) uiaElementHashes.delete(hash);
    }
    return createHash("sha256").update(hashes.join(",")).digest("hex").slice(0, 16);
  };
  const invalidateElementsCache = () => {
    cachedElements = null;
    lastPerception = null;
    uiaElementHashes.clear();
  };
  const readElements = async () => {
    const cached = cachedElements;
    if (cached) {
      const age = Date.now() - cached.at;
      if (age < 2_000) return cached.items;
      // Nothing was touched since, so the same window still has the same controls.
      if (
        age < 15_000 &&
        cached.front &&
        (await driver.frontWindow().catch(() => "")) === cached.front
      ) {
        return cached.items;
      }
    }
    const items = await driver.elements();
    const digest = uiaDigest(items);
    if (cached && cached.digest === digest) {
      cachedElements = { ...cached, at: Date.now() };
      return cached.items;
    }
    cachedElements = {
      items,
      at: Date.now(),
      front: items.find((item) => item.scope === "window")?.windowTitle ?? "",
      digest,
    };
    return items;
  };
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
    if (now >= graceUntil) invalidateElementsCache();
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
      executionMode: settings.executionMode,
      policyRules: settings.policyRules,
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
    const enteringControl = next === "controlling" && phase !== "controlling";
    if (enteringControl) extendGrace();
    phase = next;
    killState = reduceKillSwitch(killState, { type: "session", session: next }).state;
    if (next === "controlling") {
      const mainWin = options.getMainWindow?.() ?? null;
      if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()) {
        mainWin.minimize();
        minimizedMainForRun = true;
      }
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
      if (minimizedMainForRun) {
        const mainWin = options.getMainWindow?.() ?? null;
        if (mainWin && !mainWin.isDestroyed()) {
          if (mainWin.isMinimized()) mainWin.restore();
          mainWin.show();
        }
        minimizedMainForRun = false;
      }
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
      executionMode: settings.executionMode,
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
    ghost = { x: dipX, y: dipY };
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

  async function grabScreen(
    display: HostDisplay,
  ): Promise<{ image: Electron.NativeImage; rawPath?: string }> {
    const physicalW = Math.max(1, Math.round(display.dipWidth * (display.scaleFactor || 1)));
    const physicalH = Math.max(1, Math.round(display.dipHeight * (display.scaleFactor || 1)));
    if (process.platform === "win32" && grabFailures < 3) {
      const rawPath = join(markDir, `frame-${captureGeneration % 2}.bgra`);
      try {
        mkdirSync(markDir, { recursive: true });
        await driver.grab(
          { x: display.physicalX, y: display.physicalY, w: physicalW, h: physicalH },
          rawPath,
        );
        const pixels = readFileSync(rawPath);
        if (pixels.length !== physicalW * physicalH * 4) throw new Error("short frame");
        const image = nativeImage.createFromBitmap(pixels, { width: physicalW, height: physicalH });
        if (image.isEmpty()) throw new Error("empty frame");
        grabFailures = 0;
        return { image, rawPath };
      } catch (error) {
        grabFailures += 1;
        console.warn("[host] fast capture failed", error instanceof Error ? error.message : error);
      }
    }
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
    return { image: source.thumbnail };
  }

  /** Our own chip and pointer ghost, in screenshot pixels. */
  function overlayAreas(
    display: HostDisplay,
    width: number,
    height: number,
    withGhost = true,
  ): ScreenArea[] {
    const sx = width / Math.max(1, display.dipWidth);
    const sy = height / Math.max(1, display.dipHeight);
    const area = (x: number, y: number, w: number, h: number): ScreenArea => ({
      left: (x - display.dipX) * sx,
      top: (y - display.dipY) * sy,
      w: w * sx,
      h: h * sy,
    });
    const areas: ScreenArea[] = [];
    if (chip && !chip.isDestroyed() && chip.isVisible()) {
      const b = chip.getBounds();
      areas.push(area(b.x, b.y, b.width, b.height));
    }
    const overlay = overlays.get(display.id);
    if (withGhost && ghost && overlay && !overlay.isDestroyed() && overlay.isVisible()) {
      areas.push(area(ghost.x - 24, ghost.y - 24, 48, 48));
    }
    return areas;
  }

  async function capture(display: HostDisplay) {
    if (!settings.optedIn)
      throw new Error("Host control is off, so this computer's screen was not captured.");
    const { image: full, rawPath } = await grabScreen(display);
    const size = full.getSize();
    const scaled = downscaleSize(size.width, size.height);
    const resized =
      scaled.width === size.width && scaled.height === size.height
        ? full
        : full.resize({ width: scaled.width, height: scaled.height, quality: "good" });
    const bitmap = Buffer.from(resized.toBitmap());
    const covered = overlayAreas(display, scaled.width, scaled.height);
    const pixelHash = screenFingerprint(bitmap, scaled.width, scaled.height, covered);
    let perception: Awaited<ReturnType<typeof labelScreen>> = { marks: [] };
    let thumb: Buffer = Buffer.alloc(0);
    try {
      const front = process.platform === "win32" ? await driver.frontWindow().catch(() => "") : "";
      const key = `${display.id}:${front}:${pixelHash}`;
      if (
        lastPerception &&
        lastPerception.key === key &&
        Date.now() - lastPerception.at < 10_000 &&
        lastPerception.value.marks.length
      ) {
        perception = lastPerception.value;
        thumb = resized.resize({ width: 220, quality: "good" }).toJPEG(36);
      } else {
        const pending = labelScreen(
          display,
          full,
          resized,
          scaled.width,
          scaled.height,
          overlayAreas(display, scaled.width, scaled.height, false),
          rawPath,
        );
        thumb = resized.resize({ width: 220, quality: "good" }).toJPEG(36);
        perception = await pending;
        lastPerception = { key, at: Date.now(), value: perception };
      }
    } catch {
      // A labeling failure must not undo a click that already happened.
      perception = { marks: [] };
      lastPerception = null;
    } finally {
      if (rawPath) unlink(rawPath, () => undefined);
    }
    if (!thumb.length) thumb = resized.resize({ width: 220, quality: "good" }).toJPEG(36);
    if (lastEncoded && lastEncoded.hash === pixelHash) {
      captureGeneration += 1;
      return {
        jpeg: lastEncoded.jpeg,
        thumb: lastEncoded.thumb,
        width: lastEncoded.width,
        height: lastEncoded.height,
        marks: lastEncoded.marks,
        hash: pixelHash,
        generation: captureGeneration,
        ...(lastEncoded.rawElements ? { rawElements: lastEncoded.rawElements } : {}),
        ...(lastEncoded.screenText ? { screenText: lastEncoded.screenText } : {}),
        ...(lastEncoded.frontWindow ? { frontWindow: lastEncoded.frontWindow } : {}),
      };
    }
    const marks = perception.marks;
    const physicalW = Math.max(1, Math.round(display.dipWidth * (display.scaleFactor || 1)));
    const physicalH = Math.max(1, Math.round(display.dipHeight * (display.scaleFactor || 1)));
    const sx = scaled.width / physicalW;
    const sy = scaled.height / physicalH;
    const passwordRects = (perception.rawElements ?? [])
      .filter((item) => item.isPassword === true)
      .map((item) => ({
        x: (item.x - display.physicalX) * sx,
        y: (item.y - display.physicalY) * sy,
        w: item.w * sx,
        h: item.h * sy,
      }));
    if (passwordRects.length) {
      maskHostPasswordRects(bitmap, scaled.width, scaled.height, passwordRects);
    }
    let marked: Buffer;
    if (marks.length || passwordRects.length) {
      if (marks.length) paintMarks(bitmap, scaled.width, scaled.height, marks);
      const painted = nativeImage.createFromBitmap(bitmap, {
        width: scaled.width,
        height: scaled.height,
      });
      marked = painted.toJPEG(60);
      if (marked.length > 200_000) marked = painted.toJPEG(45);
    } else {
      let quality = 60;
      marked = resized.toJPEG(quality);
      while (marked.length > 140_000 && quality > 28) {
        quality -= 8;
        marked = resized.toJPEG(quality);
      }
    }
    captureGeneration += 1;
    lastEncoded = {
      hash: pixelHash,
      jpeg: marked,
      thumb,
      width: scaled.width,
      height: scaled.height,
      marks,
      ...(perception.rawElements ? { rawElements: perception.rawElements } : {}),
      ...(perception.screenText ? { screenText: perception.screenText } : {}),
      ...(perception.frontWindow ? { frontWindow: perception.frontWindow } : {}),
    };
    return {
      jpeg: marked,
      thumb,
      width: scaled.width,
      height: scaled.height,
      marks,
      hash: pixelHash,
      generation: captureGeneration,
      ...(perception.rawElements ? { rawElements: perception.rawElements } : {}),
      ...(perception.screenText ? { screenText: perception.screenText } : {}),
      ...(perception.frontWindow ? { frontWindow: perception.frontWindow } : {}),
    };
  }

  async function labelScreen(
    display: HostDisplay,
    full: Electron.NativeImage,
    shot: Electron.NativeImage,
    width: number,
    height: number,
    chipArea: readonly ScreenArea[] = [],
    rawPath?: string,
  ): Promise<{
    marks: ReturnType<typeof mergeMarks>;
    rawElements?: import("./host-computer").HostElement[];
    screenText?: string;
    frontWindow?: string;
  }> {
    if (process.platform !== "win32") return { marks: [] };
    mkdirSync(markDir, { recursive: true });
    // Unique names: the previous OCR or detector may still hold the last file open.
    const fullPath = rawPath
      ? HOST_FRAME
      : join(markDir, `full-${display.id || display.index}.jpg`);
    const shotPath = rawPath ?? join(markDir, `shot-${display.id || display.index}.jpg`);
    const fullSize = full.getSize();
    if (!rawPath) {
      try {
        writeFileSync(fullPath, full.toJPEG(72));
        writeFileSync(shotPath, shot.toJPEG(72));
      } catch {
        return { marks: [] };
      }
    }
    const scaleX = fullSize.width > 0 ? width / fullSize.width : 1;
    const scaleY = fullSize.height > 0 ? height / fullSize.height : 1;
    const boxes: HostMarkBox[] = [];
    let rawElements: import("./host-computer").HostElement[] | undefined;
    let frontWindow: string | undefined;
    try {
      const [iconBoxes, perceived] = await Promise.all([
        (rawPath ? icons.detect(rawPath, fullSize) : icons.detect(shotPath)).catch(() => []),
        driver.perceive(fullPath).catch(() => null),
      ]);
      if (perceived) {
        rawElements = perceived.elements;
        cachedElements = {
          items: perceived.elements,
          at: Date.now(),
          front: perceived.front,
          digest: uiaDigest(perceived.elements),
        };
        if (perceived.front) frontWindow = perceived.front;
        for (const element of perceived.elements) {
          const left = (element.x - display.physicalX) * scaleX;
          const top = (element.y - display.physicalY) * scaleY;
          boxes.push({
            name: element.name,
            source: "uia",
            role: element.role,
            scope: element.scope,
            left,
            top,
            w: element.w * scaleX,
            h: element.h * scaleY,
          });
        }
        for (const line of perceived.lines) {
          boxes.push({
            name: line.text,
            source: "ocr",
            left: line.x * scaleX,
            top: line.y * scaleY,
            w: line.w * scaleX,
            h: line.h * scaleY,
          });
        }
      } else {
        try {
          const found = await driver.elements();
          rawElements = found;
          cachedElements = { items: found, at: Date.now(), front: "", digest: uiaDigest(found) };
          for (const element of found) {
            const left = (element.x - display.physicalX) * scaleX;
            const top = (element.y - display.physicalY) * scaleY;
            boxes.push({
              name: element.name,
              source: "uia",
              role: element.role,
              scope: element.scope,
              left,
              top,
              w: element.w * scaleX,
              h: element.h * scaleY,
            });
          }
        } catch {
          // Marks still come from OCR and the icon detector.
        }
        try {
          const lines = await driver.ocr(fullPath);
          for (const line of lines) {
            boxes.push({
              name: line.text,
              source: "ocr",
              left: line.x * scaleX,
              top: line.y * scaleY,
              w: line.w * scaleX,
              h: line.h * scaleY,
            });
          }
        } catch {
          // OCR is optional.
        }
      }
      const iconX = rawPath ? scaleX : 1;
      const iconY = rawPath ? scaleY : 1;
      for (const icon of iconBoxes) {
        boxes.push({
          name: "icon",
          source: "icon",
          left: icon.left * iconX,
          top: icon.top * iconY,
          w: icon.w * iconX,
          h: icon.h * iconY,
        });
      }
    } finally {
      if (!rawPath) {
        unlink(fullPath, () => undefined);
        unlink(shotPath, () => undefined);
      }
    }
    const visible = withoutOverlayText(boxes, chipArea);
    const screenText = readScreenText(visible);
    return {
      marks: mergeMarks(visible),
      ...(rawElements ? { rawElements } : {}),
      ...(screenText ? { screenText } : {}),
      ...(frontWindow ? { frontWindow } : {}),
    };
  }

  async function handle(request: HostComputerRequest): Promise<void> {
    if (!request.runId || !request.actionId || !request.agentId) return;
    if (request.machineId && request.machineId !== settings.machineId) return;
    if (request.agentId !== settings.masterBotId) return;
    if (settings.executionMode === "sandbox") {
      options.sendGateway({
        type: "hostComputerResult",
        runId: request.runId,
        actionId: request.actionId,
        ok: false,
        result: {
          ok: false,
          error: "Sandbox mode does not control this PC. Switch to Protected PC to continue.",
        },
      });
      return;
    }
    const args = request.args ?? {};
    action = describeHostAction(String(args.action ?? "screenshot"), args);
    const mutating = ["type", "click", "double_click", "key"].includes(String(args.action ?? ""));
    if (mutating && process.platform === "win32") {
      const front = await driver.frontWindow().catch(() => "");
      const sensitive = await inspectHostCdpSensitive(front).catch(() => ({
        sensitive: false,
        reason: null,
        detail: "",
      }));
      if (sensitive.sensitive && sensitive.reason) {
        if (phase === "controlling") setPhase("paused");
        options.sendGateway({
          type: "sensitive_gate_paused",
          agentId: request.agentId,
          runId: request.runId,
          reason: sensitive.reason,
          detail: sensitive.detail,
        });
        options.sendGateway({
          type: "human_takeover_required",
          agentId: request.agentId,
          runId: request.runId,
          reason: sensitive.reason,
          detail: sensitive.detail,
        });
        options.sendGateway({
          type: "hostComputerResult",
          runId: request.runId,
          actionId: request.actionId,
          ok: false,
          result: {
            ok: false,
            paused: true,
            sensitiveGatePaused: true,
            humanTakeoverRequired: true,
            sensitiveReason: sensitive.reason,
            skipScreenshot: true,
            summary: `Paused: ${sensitive.detail || sensitive.reason}`,
            error: `Paused: ${sensitive.detail || sensitive.reason}`,
          },
        });
        return;
      }
    }
    if (runId !== request.runId) invalidateElementsCache();
    runId = request.runId;
    agentId = request.agentId;
    if (phase === "idle" || phase === "off") pauseHeld = false;
    const wasMinimizedBefore = minimizedMainForRun;
    if (settings.optedIn && phase !== "paused") setPhase("controlling");
    else emitStatus();
    if (!wasMinimizedBefore && minimizedMainForRun) {
      await sleep(160);
    }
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
      recent: recentClicks,
      marks: screenMarks,
      captureGeneration,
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
          hash: shot.hash ?? frameSample(shot.jpeg),
          marks: shot.marks,
          generation: shot.generation,
          ...(shot.rawElements ? { rawElements: shot.rawElements } : {}),
          ...(shot.screenText ? { screenText: shot.screenText } : {}),
          ...(shot.frontWindow ? { frontWindow: shot.frontWindow } : {}),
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
        invalidateElementsCache();
        const now = Date.now();
        botTypedAt = now;
        botClickedAt = now;
        await driver.button(button, count);
      },
      uiaAct: async (input) => {
        invalidateElementsCache();
        const front = await driver.frontWindow().catch(() => "");
        if (hostBrowserCdpEnabled() && looksLikeChromiumWindow(front)) {
          if (input.pattern === "invoke") {
            const cdp = await tryHostBrowserCdp(front, { action: "click", element: input.name });
            if (cdp?.ok) return { ok: true, used: "invoke" };
          }
          if (input.pattern === "setvalue") {
            const cdp = await tryHostBrowserCdp(front, {
              action: "type",
              element: input.name,
              ...(input.value !== undefined ? { text: input.value } : {}),
            });
            if (cdp?.ok) return { ok: true, used: "setvalue" };
          }
        }
        return driver.uiaAct(input);
      },
      drag: async (path, delayMs) => {
        invalidateElementsCache();
        for (const point of path) {
          commanded = { x: point.dipX, y: point.dipY };
          commandedAt = Date.now();
          showGhost(point.dipX, point.dipY);
        }
        await driver.drag(path.map((point) => ({ x: point.x, y: point.y })));
        if (delayMs) await sleep(Math.min(delayMs, 16));
      },
      scroll: async (dx, dy) => {
        invalidateElementsCache();
        await driver.scroll(dx, dy);
      },
      typeText: async (text) => {
        invalidateElementsCache();
        botTypedAt = Date.now();
        await driver.typeText(text);
      },
      key: async (tokens) => {
        invalidateElementsCache();
        botTypedAt = Date.now();
        await driver.key(tokens);
      },
      windows: () => driver.windows(),
      frontWindow: () => driver.frontWindow(),
      focusWindow: async (id) => {
        invalidateElementsCache();
        await driver.focusWindow(id);
      },
      launchApp: async (target) => {
        invalidateElementsCache();
        return await driver.launchApp(target);
      },
      ...(process.platform === "win32"
        ? {
            elements: () => readElements(),
            nameAt: (x: number, y: number) => driver.nameAt(x, y),
            windowAt: (x: number, y: number) => driver.windowAt(x, y),
          }
        : {}),
      runCommand: async (command, timeoutMs) => {
        invalidateElementsCache();
        const open = process.platform === "win32" ? simpleUrlOpen(command) : null;
        if (open) {
          try {
            await driver.openUrl(open.url, open.browser);
            return { exitCode: 0, output: "", timedOut: false };
          } catch {
            // Let PowerShell report the real failure.
          }
        }
        return await runHostCommand(command, timeoutMs);
      },
      wait: (ms) => sleep(ms),
      ...(process.platform === "win32" && grabFailures < 3
        ? {
            settleScreen: async (displayIndex: number, _previous: string | null, maxMs: number) => {
              const display = execState.displays.find((item) => item.index === displayIndex);
              if (!display) return;
              const scale = display.scaleFactor || 1;
              await driver.settle(
                {
                  x: display.physicalX,
                  y: display.physicalY,
                  w: Math.round(display.dipWidth * scale),
                  h: Math.round(display.dipHeight * scale),
                },
                maxMs,
              );
            },
          }
        : {}),
    });
    frame = result.frame;
    hash = result.hash;
    if (result.needsConfirmation && minimizedMainForRun) {
      const mainWin = options.getMainWindow?.() ?? null;
      if (mainWin && !mainWin.isDestroyed()) {
        if (mainWin.isMinimized()) mainWin.restore();
        mainWin.show();
      }
      minimizedMainForRun = false;
    }
    if (result.sensitiveGatePaused && result.sensitiveReason) {
      if (phase === "controlling") setPhase("paused");
      options.sendGateway({
        type: "sensitive_gate_paused",
        agentId: request.agentId,
        runId: request.runId,
        reason: result.sensitiveReason,
        detail: result.summary,
      });
      options.sendGateway({
        type: "human_takeover_required",
        agentId: request.agentId,
        runId: request.runId,
        reason: result.sensitiveReason,
        detail: result.summary,
      });
    }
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
    try {
      for (const name of readdirSync(markDir)) {
        if (name.endsWith(".jpg") || name.endsWith(".bgra")) {
          unlink(join(markDir, name), () => undefined);
        }
      }
    } catch {
      // markDir may not exist yet.
    }
    registerKillShortcut();
    ipcMain.handle("host:getState", () => state());
    ipcMain.handle("host:getLog", () => log.slice(0, 50));
    ipcMain.handle("host:optIn", async (_event, enabled: unknown) => {
      const on = enabled === true;
      settings.optedIn = on;
      settings.executionMode = on ? "protected_pc" : "sandbox";
      if (on) await promptPermissions();
      if (!on) {
        driver.stop();
        icons.stop();
        helper = "off";
        helperError = "";
        setPhase("off");
      } else if (phase === "off") setPhase("idle");
      persist();
      registerKillShortcut();
      if (on) {
        icons.warmup();
        await refreshHelper();
      }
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
    ipcMain.handle("execution:getMode", () => settings.executionMode);
    ipcMain.handle("execution:setMode", (_event, value: unknown) => {
      const mode = value === "protected_pc" ? "protected_pc" : "sandbox";
      settings.executionMode = mode;
      if (mode === "sandbox" && settings.optedIn) {
        settings.optedIn = false;
        driver.stop();
        icons.stop();
        helper = "off";
        helperError = "";
        setPhase("off");
        registerKillShortcut();
      }
      persist();
      publishState();
      emitStatus();
      return state();
    });
    ipcMain.handle("policy:getRules", () => settings.policyRules);
    ipcMain.handle("policy:setRules", (_event, value: unknown) => {
      settings.policyRules = parsePolicyRules(value);
      persist();
      emitStatus();
      return settings.policyRules;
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
      icons.warmup();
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
    inspectForegroundWindow: async () => {
      const masterBotId = settings.masterBotId ?? null;
      if (!settings.optedIn) {
        return { title: "", app: "", masterBotId };
      }
      try {
        const [frontTitle, wins] = await Promise.all([
          driver.frontWindow().catch(() => ""),
          driver.windows().catch(() => []),
        ]);
        const active = wins.find((w) => frontTitle && w.title === frontTitle) ?? wins[0] ?? null;
        const parsedPid = active?.id ? Number.parseInt(active.id, 10) : Number.NaN;
        return {
          title: (active?.title || frontTitle || "").trim(),
          app: (active?.app || "").trim(),
          ...(Number.isFinite(parsedPid) && parsedPid > 0 ? { pid: parsedPid } : {}),
          masterBotId,
        };
      } catch {
        return { title: "", app: "", masterBotId };
      }
    },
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
      icons.stop();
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

/** A command that only opens one web page, which the helper can run directly. */
function simpleUrlOpen(command: string): { url: string; browser: string } | null {
  const match = command
    .trim()
    .match(
      /^Start-Process\s+(?:(chrome|msedge|brave|firefox)\s+)?(?:'--remote-debugging-port=\d+'\s+)?(['"])(https?:\/\/[^'"\s`$;|<>]+)\2$/i,
    );
  if (!match?.[3]) return null;
  return { url: match[3], browser: (match[1] ?? "").toLowerCase() };
}

function runHostCommand(
  command: string,
  timeoutMs: number,
): Promise<{ exitCode: number | null; output: string; timedOut: boolean }> {
  const [file, args] =
    process.platform === "win32"
      ? ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command]]
      : ["/bin/sh", ["-c", command]];
  return new Promise((resolve) => {
    const chunks: string[] = [];
    let size = 0;
    let timedOut = false;
    const child = spawn(file, args, { cwd: homedir(), windowsHide: true });
    const collect = (data: Buffer) => {
      if (size > 200_000) return;
      const text = data.toString("utf8");
      size += text.length;
      chunks.push(text);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ exitCode: null, output: error.message, timedOut: false });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, output: chunks.join(""), timedOut });
    });
  });
}

function parsePolicyRules(value: unknown): StoredSettings["policyRules"] {
  if (!Array.isArray(value)) return [];
  const rules: StoredSettings["policyRules"] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    if (row.effect !== "allow" && row.effect !== "deny") continue;
    const tier = row.tier;
    rules.push({
      ...(typeof row.id === "string" ? { id: row.id } : {}),
      effect: row.effect,
      ...(tier === 0 || tier === 1 || tier === 2 || tier === 3 ? { tier } : {}),
      ...(typeof row.app === "string" ? { app: row.app } : {}),
      ...(typeof row.domain === "string" ? { domain: row.domain } : {}),
      ...(typeof row.action === "string" ? { action: row.action } : {}),
      ...(typeof row.tool === "string" ? { tool: row.tool } : {}),
      ...(typeof row.expiresAt === "string" ? { expiresAt: row.expiresAt } : {}),
    });
  }
  return rules.slice(0, 100);
}

function isCategory(value: unknown): value is ConfirmCategory {
  return typeof value === "string" && (CONFIRM_CATEGORIES as readonly string[]).includes(value);
}

function readSettings(path: string): StoredSettings {
  const fallback: StoredSettings = {
    optedIn: false,
    mouseSpeed: "instant",
    confirmCategories: [...DEFAULT_CONFIRM_CATEGORIES],
    masterBotId: null,
    machineId: cryptoRandom(),
    executionMode: "sandbox",
    policyRules: [],
  };
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<StoredSettings>;
    return {
      optedIn: parsed.optedIn === true,
      mouseSpeed:
        parsed.mouseSpeed === "instant" ||
        parsed.mouseSpeed === "fast" ||
        parsed.mouseSpeed === "visible"
          ? parsed.mouseSpeed
          : "instant",
      confirmCategories: Array.isArray(parsed.confirmCategories)
        ? parsed.confirmCategories.filter(isCategory)
        : [...DEFAULT_CONFIRM_CATEGORIES],
      masterBotId: typeof parsed.masterBotId === "string" ? parsed.masterBotId : null,
      machineId:
        typeof parsed.machineId === "string" && parsed.machineId
          ? parsed.machineId
          : fallback.machineId,
      executionMode:
        parsed.executionMode === "protected_pc" || parsed.executionMode === "sandbox"
          ? parsed.executionMode
          : parsed.optedIn === true
            ? "protected_pc"
            : "sandbox",
      policyRules: parsePolicyRules(parsed.policyRules),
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
