/**
 * Master-bot session on the user's computer.
 * Opt-in, kill switch, overlay, and input all live in the main process.
 * The screen is never captured unless host control is on.
 */

import { mkdirSync, readFileSync, readdirSync, unlink, writeFileSync } from "node:fs";
import {randomUUID} from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  systemPreferences,
} from "electron";
import { APPROVAL_WAIT_MS, raiseWindow } from "./approval-attention";
import {liveAction,type LiveProposal,type LiveOutcome} from "./live-action";
import {
  type HostCdpSession,
  hostBrowserCdpEnabled,
  looksLikeChromiumWindow,
  readHostInvoices,
  withHostCdpSession,
} from "./host-browser-cdp";
import {
  HOST_CAPTURE_MASK_VERSION,
  captureAccessibilityDigest,
  captureMaskDigest,
  captureMaskUncertain,
  capturePixelDigest,
  createCaptureIconReader,
  createGrabCooldown,
  encodeRedactedCapture,
  encodedFrameReusable,
  passwordRectsFromElements,
  pickCaptureSource,
  unmaskedVisualBoxes,
} from "./host-capture";
import {
  CONFIRM_CATEGORIES,
  type ConfirmCategory,
  DEFAULT_CONFIRM_CATEGORIES,
  HOST_RUN_OUTPUT_LIMIT,
  HOST_TAKEOVER_GRACE_MS,
  type HostDisplay,
  type HostDocumentSession,
  type HostExecState,
  type HostFrame,
  type HostFrontIdentity,
  type HostObservedView,
  type HostLogEntry,
  type HostPhase,
  KILL_SHORTCUT,
  type MouseSpeed,
  type UncertainHostWrite,
  armHostGrace,
  buildHostLogEntry,
  createHostActionLedger,
  createHostGeometryMemory,
  createHostLinkState,
  describeHostAction,
  detectUserClick,
  detectUserKey,
  detectUserMouse,
  disconnectHostLink,
  downscaleSize,
  executeHostRequest,
  frameSample,
  gateHostAction,
  hostApprovalDigest,
  approvalDigestMatches,
  classifyHostRisk,
  guardedHostRisk,
  relaxedHostRisk,
  initialKillSwitch,
  isHostDisconnectError,
  maskHostPasswordRects,
  parseHostRequest,
  reconnectHostLink,
  reduceKillSwitch,
  rejectDuplicateHostAction,
  rememberHostAction,
  resumeHostLink,
  shouldAutoResumeHostPause,
} from "./host-computer";
import { applyCoordinateProfileToRequest } from "./host-coordinates";
import { applyTypedOpen, defaultOpenCatalog } from "./host-open";
import {
  previewBlocksRequest,
  previewCaptureResult,
  previewPrediction,
  type PreviewFrame,
} from "./host-preview";
import { liveScreenGate, maskedFrameMayLeave } from "./live-screen";
import { HOST_FRAME, createHostDriver } from "./host-driver";
import {
  LatestFrameBuffer,
  continuousPerceptionEnabled,
  startContinuousPerception,
  startForegroundWatch,
} from "./host-perception";
import { type IconBox, createIconDetector } from "./host-icons";
import { clipShellOutput, runHostShell } from "./host-shell";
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
import {
  buildHostObservation,
  discardLatePerception,
  hostInputMismatch,
  hostObservationId,
  usesHostInput,
} from "./host-observation";
import {
  type HostCapturePerception,
  type HostObservedShot,
  type HostTelemetryMeter,
  bindHostRegion,
  createHostObserver,
  createHostTelemetry,
  hostCapabilitiesFor,
  hostEnrichmentNeeds,
  hostEvidenceFromRequest,
  hostObservationPayload,
  hostObservedView,
  hostPerceptionSources,
  hostTextContinuationOf,
} from "./host-observe";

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
  localReply?: (result: Record<string,unknown>)=>void;
  type: "hostComputerRequest";
  agentId?: string;
  runId?: string;
  actionId?: string;
  machineId?: string;
  args?: Record<string, unknown>;
  approved?: boolean;
  approvedCategory?: string;
  approvalDigest?: string;
  observationId?: string;
  taskRevision?: number;
  protocolVersion?: number;
  /** Runner-derived evidence need. Never read from args. */
  evidence?: unknown;
  /** Runner-derived. Never read from args. */
  background?: { timeoutMs?: unknown; cwd?: unknown; language?: unknown };
  autoAllow?: boolean;
  preApproved?: boolean;
  preview?: boolean;
}

const OVERLAY_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden}
#border{position:fixed;inset:0;border:2px solid rgba(242,139,130,.92);box-shadow:inset 0 0 0 1px rgba(255,255,255,.28), inset 0 0 28px rgba(242,139,130,.16);pointer-events:none}
#ghost{position:absolute;width:28px;height:28px;margin:-16px 0 0 -16px;border:1px solid rgba(255,255,255,.55);border-radius:50%;background:rgba(242,139,130,.32);box-shadow:0 0 0 6px rgba(242,139,130,.16), inset 0 1px 0 rgba(255,255,255,.45);display:none}
#caption{position:absolute;display:none;max-width:220px;padding:2px 6px;border-radius:6px;background:rgba(20,16,16,.78);color:#fff;font:12px sans-serif;pointer-events:none}
</style></head><body><div id="border"></div><div id="ghost"></div><div id="caption"></div>
<script>
window.hostOverlay = function (state) {
  var ghost = document.getElementById("ghost");
  var caption = document.getElementById("caption");
  if (!ghost) return;
  if (!state || !state.show) { ghost.style.display = "none"; if (caption) caption.style.display = "none"; return; }
  ghost.style.display = "block";
  ghost.style.left = state.x + "px";
  ghost.style.top = state.y + "px";
  if (!caption) return;
  if (!state.caption) { caption.style.display = "none"; return; }
  caption.style.display = "block";
  caption.textContent = state.caption;
  caption.style.left = (state.x + 18) + "px";
  caption.style.top = (state.y + 18) + "px";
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
  maskedLiveFrame(): Promise<
    | { ok: true; masked: true; data: string; width: number; height: number }
    | { ok: false; error: string }
  >;
  onGatewayFrame(frame: { type?: string }): void;
  /** Shows the chat window for an approval. False when another run is driving this PC. */
  holdForApproval(key: string, runId: string): boolean;
  releaseApproval(match: { key?: string; runId: string }): void;
  onGatewayLost(): void;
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
  const startIconRead = createCaptureIconReader<IconBox>();
  let captureFileId = 0;
  const markDir = join(options.userData, "host-marks");
  let minimizedMainForRun = false;
  /** Approvals the user is answering in the chat window. */
  const approvalHolds = new Map<string, { runId: string; timer: ReturnType<typeof setTimeout> }>();
  /** True from the moment the chat window is raised until the next host action hides it. */
  let userAnswering = false;
  let deferredRaise = false;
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
  let controlEpoch = 0;
  let activeActionId: string | null = null;
  let live: {
    id:string; agent:string; busy:boolean; calls:Set<string>;
    frames:Map<string,{target:string;display:string;time:number;image:string}>;
    timer?:ReturnType<typeof setTimeout>;
  } | null=null;
  let arming=false;
  function releaseLive(){
    if(!live)return;
    clearTimeout(live.timer);
    const win=options.getMainWindow?.();
    if(win && !win.isDestroyed()){
      win.webContents.setBackgroundThrottling(true);
      win.webContents.send("live:stopped",live.id);
    }
    live=null;
  }
  let latestRevision: number | undefined;
  let observedRevision: number | undefined;
  const closedRuns = new Set<string>();
  /** Commands running in the background. They never take over the screen. */
  const backgroundRuns = new Map<string, { runId: string; agentId: string; cancelled: boolean }>();
  const recentClicks: { last: { x: number; y: number; at: number; name: string } | null } = {
    last: null,
  };
  const actionLedger = createHostActionLedger();
  const link = createHostLinkState(actionLedger);
  const geometry = createHostGeometryMemory();
  const documentRead: { current: HostDocumentSession | null } = { current: null };
  const perceptionBuffer = new LatestFrameBuffer();
  let perceptionLoop: { stop(): void } | null = null;
  let observedControls = "";
  let lastPreviewFrame: PreviewFrame | null = null;
  const stopPerception = () => {
    perceptionLoop?.stop();
    perceptionLoop = null;
  };
  const startPerception = () => {
    if (!continuousPerceptionEnabled() || perceptionLoop || !settings.optedIn) return;
    perceptionLoop = startContinuousPerception(
      {
        frontWindow: () => driver.frontWindow(),
        elements: () => driver.elements(),
      },
      perceptionBuffer,
      { active: () => phase === "controlling", watch: startForegroundWatch() },
    );
  };
  driver.holdOnDisconnect?.(true);
  driver.onDisconnect?.(() => {
    pauseForDisconnect("Paused — the host helper disconnected");
  });
  const uncertainWrite: { pending: UncertainHostWrite | null } = { pending: null };
  const screenMarks: { list: PaintedHostMark[]; generation?: number; observationId?: string } = {
    list: [],
  };
  let captureGeneration = 0;
  let currentObservationId = "";
  let currentObservation: ReturnType<typeof buildHostObservation> | null = null;
  let lastPerception: {
    key: string;
    at: number;
    visualAt: number;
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
    surface: string;
    display: string;
    maskVersion: number;
    maskDigest: string;
    perceptionGeneration: number;
    accessibilityDigest: string;
    observationId: string;
    target?: string;
  } | null = null;
  let perceptionGeneration = 0;
  const grabCooldown = createGrabCooldown();
  const observed: { current: HostObservedView | null } = { current: null };
  let requestMeter: { actionId: string; meter: HostTelemetryMeter } | null = null;
  let ghost: { x: number; y: number } | null = null;
  let cachedElements: {
    items: import("./host-computer").HostElement[];
    at: number;
    front: string;
    target?: string;
    truncated?: boolean;
  } | null = null;
  let listedTruncated = false;
  const invalidateElementsCache = () => {
    cachedElements = null;
    // Input always invalidates control identities. Text and icons may survive
    // only when the next frame proves that every source pixel is identical.
    if (lastPerception?.value.visualBoxes) {
      lastPerception.value = { marks: [], visualBoxes: lastPerception.value.visualBoxes };
    } else lastPerception = null;
  };
  const elementsTarget = async () => {
    if (!driver.frontIdentity) return "";
    const id = await driver.frontIdentity().catch(() => null);
    return id?.token ? `${id.token}|${id.document ?? ""}` : "";
  };
  const readElements = async () => {
    const cached = cachedElements;
    if (cached?.front && Date.now() - cached.at < 750) {
      const same = driver.frontIdentity
        ? Boolean(cached.target) && (await elementsTarget()) === cached.target
        : (await driver.frontWindow().catch(() => "")) === cached.front;
      if (same) {
        listedTruncated = cached.truncated === true;
        observer.hooks.meter().cache("elements");
        return cached.items;
      }
    }
    const target = await elementsTarget();
    const meter = observer.hooks.meter();
    const started = meter.now();
    const items = await driver.elements().finally(() => meter.add("uia", meter.now() - started));
    listedTruncated = driver.elementsTruncated?.() === true;
    cachedElements = {
      items,
      at: Date.now(),
      front: items.find((item) => item.scope === "window")?.windowTitle ?? "",
      target,
      truncated: listedTruncated,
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
  /** Only an explicit Resume may return control after a takeover. */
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
    if (userAnswering) {
      cachedElements = null;
      return;
    }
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

  function clearApprovalHolds(): void {
    for (const hold of approvalHolds.values()) clearTimeout(hold.timer);
    approvalHolds.clear();
    deferredRaise = false;
  }

  function raiseForApproval(): void {
    deferredRaise = false;
    const mainWin = options.getMainWindow?.() ?? null;
    if (!mainWin || mainWin.isDestroyed()) return;
    userAnswering = true;
    pendingUser = null;
    // Escape belongs to the approval prompt while the user answers it.
    unregisterEscape();
    if (phase === "controlling") {
      action = "Waiting for your approval";
      paintChip();
      emitStatus();
    }
    raiseWindow(mainWin);
    minimizedMainForRun = false;
  }

  function holdForApproval(key: string, heldRun: string): boolean {
    if (phase === "controlling" && runId && heldRun !== runId) return false;
    const previous = approvalHolds.get(key);
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => releaseApproval({ key, runId: heldRun }), APPROVAL_WAIT_MS);
    timer.unref?.();
    approvalHolds.set(key, { runId: heldRun, timer });
    if (activeActionId) deferredRaise = true;
    else raiseForApproval();
    return true;
  }

  function releaseApproval(match: { key?: string; runId: string }): void {
    let released = false;
    for (const [key, hold] of approvalHolds) {
      if (match.key ? key !== match.key : hold.runId !== match.runId) continue;
      clearTimeout(hold.timer);
      approvalHolds.delete(key);
      released = true;
    }
    if (!released || approvalHolds.size) return;
    deferredRaise = false;
    // Input stays with the user until the agent needs the screen again.
    if (userAnswering && phase === "controlling") {
      action = "Continuing…";
      paintChip();
      emitStatus();
    }
  }

  /** Put the chat window away before the next action looks at the foreground window. */
  async function reclaimFromApproval(): Promise<void> {
    if (!userAnswering) return;
    clearApprovalHolds();
    userAnswering = false;
    pendingUser = null;
    extendGrace();
    const mainWin = options.getMainWindow?.() ?? null;
    if (mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized()) {
      mainWin.minimize();
      minimizedMainForRun = true;
      await sleep(400);
    }
    const cursor = screen.getCursorScreenPoint();
    previousCursor = { x: cursor.x, y: cursor.y };
    if (phase === "controlling") registerEscape();
  }

  function setPhase(next: HostPhase): void {
    // A Live call has no resumable runner. Takeover must revoke it completely.
    if(next==="paused" && live){
      closeRun();
      halted=true;
      pauseHeld=true;
      stopPerception();
      next=settings.optedIn?"idle":"off";
    }
    if(next!=="controlling")releaseLive();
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
      clearApprovalHolds();
      userAnswering = false;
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
      await (driver.reconnect?.() ?? driver.probe());
      helper = "running";
      helperError = "";
      reconnectHostLink(link);
      if (phase === "idle" || phase === "off") link.paused = false;
    } catch (error) {
      helper = "failed";
      helperError = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      console.warn("[host] helper failed", helperError);
      pauseForDisconnect("Paused — the host helper disconnected");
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
      capabilities: [
        ...hostCapabilitiesFor(process.env),
        "background_run",
        ...(process.platform === "win32" ? ["windows_shell"] : []),
      ],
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
      stopBackground(true);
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
      const payload = JSON.stringify({
        show,
        x: localX,
        y: localY,
        ...(process.env.AGENTOS_HOST_PREVIEW === "1" ? { caption: "Aim" } : {}),
      });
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
      // Takeover, sensitive, and explicit pauses stay until the user presses Resume.
      void shouldAutoResumeHostPause({ held: true, lastInputAt, now });
    }, 50);
  }

  function stopPoll(): void {
    if (!pollTimer) return;
    clearInterval(pollTimer);
    pollTimer = null;
  }

  function takeover(kind: "mouse" | "key"): void {
    if (phase !== "controlling" || pauseHeld || userAnswering) return;
    if (Date.now() < graceUntil) return;
    lastInputAt = Date.now();
    pendingUser = kind;
    pauseHeld = true;
    controlEpoch++;
    invalidateObservation();
    action = kind === "key" ? "Paused — you typed" : "Paused — you moved the mouse";
    driver.stop();
    stopPerception();
    setPhase("paused");
    if (runId && agentId) {
      options.sendGateway({ type: "pause", agentId, runId });
    }
  }

  function pauseForDisconnect(reason: string): void {
    disconnectHostLink(link, currentObservationId || undefined);
    invalidateObservation();
    if (phase !== "controlling" && phase !== "paused") return;
    pauseHeld = true;
    controlEpoch++;
    pendingUser = null;
    action = reason;
    driver.stop();
    stopPerception();
    setPhase("paused");
    if (runId && agentId) {
      options.sendGateway({ type: "pause", agentId, runId });
    }
  }

  function invalidateObservation(): void {
    frame = null;
    hash = null;
    screenMarks.list = [];
    screenMarks.generation = undefined;
    screenMarks.observationId = undefined;
    currentObservationId = "";
    currentObservation = null;
    observedRevision = undefined;
    lastEncoded = null;
    lastPerception = null;
    geometry.frames.clear();
    geometry.windows = [];
    documentRead.current = null;
    observed.current = null;
    observer.invalidate();
    invalidateElementsCache();
  }

  function closeRun(): void {
    releaseLive();
    controlEpoch++;
    invalidateObservation();
    link.inspection = null;
    if (link.connected) link.paused = false;
    if (!runId) return;
    closedRuns.add(runId);
    if (closedRuns.size > 500) {
      const oldest = closedRuns.values().next().value;
      if (oldest) closedRuns.delete(oldest);
    }
  }

  function stopBackground(interrupt: boolean, only?: string): void {
    for (const job of backgroundRuns.values()) {
      if (job.cancelled || (only && job.runId !== only)) continue;
      job.cancelled = true;
      if (!interrupt) continue;
      closedRuns.add(job.runId);
      options.sendGateway({ type: "interrupt", agentId: job.agentId, runId: job.runId });
    }
  }

  function stopSession(): void {
    stopBackground(true);
    closeRun();
    halted = true;
    pauseHeld = true;
    pendingUser = null;
    const stoppingRun = runId;
    const stoppingAgent = agentId;
    driver.stop();
    stopPerception();
    setPhase(settings.optedIn ? "idle" : "off");
    if (stoppingRun && stoppingAgent) {
      options.sendGateway({ type: "interrupt", agentId: stoppingAgent, runId: stoppingRun });
    }
    killState = reduceKillSwitch(killState, { type: "reset" }).state;
  }

  function resumeSession(): void {
    if (!settings.optedIn || phase !== "paused") return;
    if (!resumeHostLink(link)) return;
    halted = false;
    pauseHeld = false;
    pendingUser = null;
    controlEpoch++;
    invalidateObservation();
    extendGrace();
    clearApprovalHolds();
    userAnswering = false;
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

  async function grabNative(rect: { x: number; y: number; w: number; h: number }) {
    const rawPath = join(markDir, `frame-${++captureFileId}.bgra`);
    try {
      mkdirSync(markDir, { recursive: true });
      const title = await driver.grab(rect, rawPath);
      const started = performance.now();
      const pixels = await readFile(rawPath);
      if (pixels.length !== rect.w * rect.h * 4) throw new Error("short frame");
      return { rawPath, pixels, title, transferMs: performance.now() - started };
    } catch (error) {
      unlink(rawPath, () => undefined);
      throw error;
    }
  }

  async function grabScreen(
    display: HostDisplay,
  ): Promise<{
    image: Electron.NativeImage;
    rawPath?: string;
    digest?: string;
    title?: string;
    transferMs?: number;
  }> {
    const physicalW = Math.max(1, Math.round(display.dipWidth * (display.scaleFactor || 1)));
    const physicalH = Math.max(1, Math.round(display.dipHeight * (display.scaleFactor || 1)));
    if (process.platform === "win32" && grabCooldown.allow()) {
      let rawPath = "";
      try {
        const got = await grabNative({
          x: display.physicalX,
          y: display.physicalY,
          w: physicalW,
          h: physicalH,
        });
        rawPath = got.rawPath;
        const started = performance.now();
        const image = nativeImage.createFromBitmap(got.pixels, { width: physicalW, height: physicalH });
        if (image.isEmpty()) throw new Error("empty frame");
        grabCooldown.succeed();
        const digest = capturePixelDigest(got.pixels);
        return {
          image,
          rawPath,
          digest,
          title: got.title,
          transferMs: got.transferMs + performance.now() - started,
        };
      } catch (error) {
        if (rawPath) unlink(rawPath, () => undefined);
        grabCooldown.fail();
        console.warn("[host] fast capture failed", error instanceof Error ? error.message : error);
      }
    }
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: physicalW, height: physicalH },
      fetchWindowIcons: false,
    });
    const source = pickCaptureSource(sources, display.id, screen.getAllDisplays().length);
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
    const meter = captureHooks.meter();
    const begun = await captureHooks.start(display);
    const grabStarted = meter.now();
    const { image: full, rawPath, digest, title, transferMs } = await grabScreen(display);
    meter.add("grab", Math.max(0, meter.now() - grabStarted - (transferMs ?? 0)));
    const transferStarted = meter.now();
    const size = full.getSize();
    const scaled = downscaleSize(size.width, size.height);
    const resized =
      scaled.width === size.width && scaled.height === size.height
        ? full
        : full.resize({ width: scaled.width, height: scaled.height, quality: "good" });
    const bitmap = resized.toBitmap();
    const exactHash = digest ?? capturePixelDigest(full === resized ? bitmap : full.toBitmap());
    const covered = overlayAreas(display, scaled.width, scaled.height);
    const pixelHash = covered.length
      ? screenFingerprint(bitmap, scaled.width, scaled.height, covered)
      : exactHash.slice(0, 16);
    meter.add("transfer", (transferMs ?? 0) + meter.now() - transferStarted);
    let perception: Awaited<ReturnType<typeof labelScreen>> = { marks: [] };
    let labeled = false;
    try {
      const front =
        title ||
        begun.target?.identity.title ||
        (process.platform === "win32" ? await driver.frontWindow().catch(() => "") : "");
      const chipArea = overlayAreas(display, scaled.width, scaled.height, false);
      const key = JSON.stringify([
        runId,
        display.id,
        display.physicalX,
        display.physicalY,
        display.dipWidth,
        display.dipHeight,
        display.scaleFactor,
        size.width,
        size.height,
        front,
        exactHash,
        chipArea,
        HOST_CAPTURE_MASK_VERSION,
        begun.key,
        captureHooks.readMode(),
      ]);
      const previous = front && lastPerception?.key === key ? lastPerception : null;
      const now = Date.now();
      if (previous?.value.marks.length && now - previous.at < 500) {
        perception = previous.value;
        meter.cache("perception");
      } else {
        const visuals =
          previous && now - previous.visualAt < 10_000 ? previous.value.visualBoxes : undefined;
        perception = await labelScreen(
          display,
          full,
          resized,
          scaled.width,
          scaled.height,
          chipArea,
          rawPath,
          visuals,
        );
        if (visuals) meter.cache("visual");
        perception = await captureHooks.read(
          begun,
          perception,
          scaled,
          size,
          Boolean(rawPath),
          chipArea,
        );
        perceptionGeneration += 1;
        lastPerception =
          front && perception.frontWindow === front && perception.rawElements
            ? {
                key,
                at: now,
                visualAt: visuals && previous ? previous.visualAt : now,
                value: perception,
              }
            : null;
      }
      const held = await captureHooks.confirm(begun, perception);
      const frontAfter =
        process.platform !== "win32" || !held
          ? ""
          : begun.target
            ? front
            : await driver.frontWindow().catch(() => "");
      const kept = discardLatePerception(perception, front, frontAfter);
      if (
        !held ||
        "discarded" in kept ||
        (front && !frontAfter) ||
        (perception.frontWindow && front && perception.frontWindow !== front)
      ) {
        perception = { marks: [] };
        lastPerception = null;
        cachedElements = null;
        labeled = false;
      } else {
        labeled = true;
        cachedElements =
          perception.rawElements && perception.frontWindow
            ? {
                items: perception.rawElements,
                at: lastPerception?.at ?? now,
                front: perception.frontWindow,
                ...(begun.target
                  ? {
                      target: `${begun.target.native.token}|${begun.target.native.document ?? ""}`,
                    }
                  : {}),
                truncated: perception.sources?.uia === "truncated",
              }
            : null;
      }
    } catch {
      // A labeling failure must not undo a click that already happened.
      perception = { marks: [] };
      lastPerception = null;
      cachedElements = null;
    } finally {
      if (rawPath) unlink(rawPath, () => undefined);
    }
    const frontWindow = perception.frontWindow ?? "";
    if (continuousPerceptionEnabled()) {
      const seen = perceptionBuffer.current();
      if (seen) observedControls = seen.controls;
    }
    const maskStarted = meter.now();
    const passwordInfo = labeled && !captureMaskUncertain(perception.maskStatus)
      ? passwordRectsFromElements(
          perception.maskElements === undefined ? perception.rawElements : perception.maskElements,
          display,
          scaled.width,
          scaled.height,
        )
      : { rects: [], uncertain: true, reason: "screen labeling failed" };
    const privacyUncertain = passwordInfo.uncertain;
    const marks = privacyUncertain ? [] : perception.marks;
    if (privacyUncertain) {
      lastPerception = null;
      lastEncoded = null;
      cachedElements = null;
    }
    const identity = {
      pixelHash: exactHash,
      surface: "host",
      frontWindow,
      width: scaled.width,
      height: scaled.height,
      display: display.id,
      maskVersion: HOST_CAPTURE_MASK_VERSION,
      maskDigest: captureMaskDigest(passwordInfo.rects),
      perceptionGeneration,
      accessibilityDigest: captureAccessibilityDigest(perception.rawElements),
      target: begun.key,
    };
    meter.add("mask", meter.now() - maskStarted);
    const reuse = encodedFrameReusable({
      previous: lastEncoded
        ? {
            pixelHash: lastEncoded.hash,
            surface: lastEncoded.surface,
            frontWindow: lastEncoded.frontWindow ?? "",
            width: lastEncoded.width,
            height: lastEncoded.height,
            display: lastEncoded.display,
            maskVersion: lastEncoded.maskVersion,
            maskDigest: lastEncoded.maskDigest,
            perceptionGeneration: lastEncoded.perceptionGeneration,
            accessibilityDigest: lastEncoded.accessibilityDigest,
            target: lastEncoded.target ?? "",
            semantics: {
              marks: lastEncoded.marks,
              ...(lastEncoded.screenText ? { screenText: lastEncoded.screenText } : {}),
              ...(lastEncoded.rawElements ? { rawElements: lastEncoded.rawElements } : {}),
              ...(lastEncoded.frontWindow ? { frontWindow: lastEncoded.frontWindow } : {}),
            },
          }
        : null,
      current: identity,
      refreshed: {
        marks,
        ...(perception.screenText ? { screenText: perception.screenText } : {}),
        ...(perception.rawElements ? { rawElements: perception.rawElements } : {}),
        ...(frontWindow ? { frontWindow } : {}),
      },
    });
    // A UIA refresh can change values or enabled states without moving
    // any badges. Keep the redacted bytes, but always use current semantics.
    const reusableBytes =
      lastEncoded &&
      reuse.reuseImage &&
      !passwordInfo.uncertain &&
      lastEncoded.jpeg.length > 0 &&
      (lastEncoded.thumb.length > 0 || !begun.thumbnail) &&
      (reuse.reuseSemantics || JSON.stringify(marks) === JSON.stringify(lastEncoded.marks));
    if (reusableBytes) meter.cache("encoded");
    const encodeStarted = meter.now();
    const encoded =
      reusableBytes && lastEncoded
        ? { ok: true as const, thumbnail: lastEncoded.thumb, screenshot: lastEncoded.jpeg }
        : encodeRedactedCapture({
            bitmap,
            width: scaled.width,
            height: scaled.height,
            rects: passwordInfo,
            maskFn: maskHostPasswordRects,
            thumbnailConsumer: begun.thumbnail,
            encodeThumbnail: (pixels, width, height) =>
              nativeImage
                .createFromBitmap(Buffer.from(pixels), { width, height })
                .resize({ width: 220, quality: "good" })
                .toJPEG(36),
            encodeScreenshot: (pixels, width, height) => {
              if (marks.length) paintMarks(pixels, width, height, marks);
              const painted = nativeImage.createFromBitmap(Buffer.from(pixels), { width, height });
              if (marks.length || passwordInfo.rects.length) {
                let jpeg = painted.toJPEG(60);
                if (jpeg.length > 200_000) jpeg = painted.toJPEG(45);
                return jpeg;
              }
              let quality = 60;
              let jpeg = painted.toJPEG(quality);
              while (jpeg.length > 140_000 && quality > 28) {
                quality -= 8;
                jpeg = painted.toJPEG(quality);
              }
              return jpeg;
            },
          });
    if (!reusableBytes && encoded.ok) meter.add("encode", meter.now() - encodeStarted);
    const thumb = (encoded.ok && begun.thumbnail && encoded.thumbnail) || Buffer.alloc(0);
    const marked = encoded.ok && encoded.screenshot ? encoded.screenshot : Buffer.alloc(0);
    captureGeneration += 1;
    const observationId = hostObservationId({
      runId,
      captureGeneration,
      displayId: display.id,
      frontWindow,
    });
    currentObservationId = observationId;
    currentObservation = buildHostObservation({
      observationId,
      runId,
      machineId: settings.machineId,
      displayId: display.id,
      scaleFactor: display.scaleFactor || 1,
      frontWindow,
      captureId: String(captureGeneration),
      capturedAt: Date.now(),
      width: scaled.width,
      height: scaled.height,
      bounds: {
        x: display.dipX,
        y: display.dipY,
        width: display.dipWidth,
        height: display.dipHeight,
      },
      scaleX: scaled.width / Math.max(1, display.dipWidth),
      scaleY: scaled.height / Math.max(1, display.dipHeight),
      ...(privacyUncertain ? {} : captureHooks.fields(begun, perception, scaled, marks)),
      ...(!privacyUncertain && perception.screenText ? { screenText: perception.screenText } : {}),
      marks,
      maskVersion: HOST_CAPTURE_MASK_VERSION,
      masked: passwordInfo.rects.length > 0,
      withheld: privacyUncertain || !encoded.ok,
    });
    screenMarks.observationId = observationId;
    lastEncoded = privacyUncertain
      ? null
      : {
          hash: exactHash,
          jpeg: marked,
          thumb,
          width: scaled.width,
          height: scaled.height,
          marks,
          surface: identity.surface,
          display: String(identity.display),
          maskVersion: HOST_CAPTURE_MASK_VERSION,
          maskDigest: identity.maskDigest,
          perceptionGeneration,
          accessibilityDigest: identity.accessibilityDigest,
          observationId,
          target: begun.key,
          ...(perception.rawElements ? { rawElements: perception.rawElements } : {}),
          ...(perception.screenText ? { screenText: perception.screenText } : {}),
          ...(frontWindow ? { frontWindow } : {}),
        };
    return captureHooks.adopt(begun, perception, {
      jpeg: marked,
      thumb,
      width: scaled.width,
      height: scaled.height,
      marks,
      hash: pixelHash,
      generation: captureGeneration,
      observationId,
      observation: currentObservation,
      ...(!privacyUncertain && perception.rawElements
        ? { rawElements: perception.rawElements }
        : {}),
      ...(!privacyUncertain && perception.screenText ? { screenText: perception.screenText } : {}),
      ...(frontWindow ? { frontWindow } : {}),
    });
  }

  async function labelScreen(
    display: HostDisplay,
    full: Electron.NativeImage,
    shot: Electron.NativeImage,
    width: number,
    height: number,
    chipArea: readonly ScreenArea[] = [],
    rawPath?: string,
    cachedVisuals?: HostMarkBox[],
  ): Promise<HostCapturePerception & { visualBoxes?: HostMarkBox[] }> {
    if (process.platform !== "win32") return { marks: [] };
    const fullSize = full.getSize();
    const scaleX = width / fullSize.width;
    const scaleY = height / fullSize.height;
    // Never let an outstanding optional detector read a subsequent frame.
    const id = ++captureFileId;
    const fullPath = rawPath ? HOST_FRAME : join(markDir, `full-${id}.jpg`);
    const shotPath = rawPath ?? join(markDir, `shot-${id}.jpg`);
    const needsFiles = !rawPath && !cachedVisuals;
    const meter = captureHooks.meter();
    try {
      if (needsFiles) {
        const started = meter.now();
        mkdirSync(markDir, { recursive: true });
        writeFileSync(fullPath, full.toJPEG(72));
        writeFileSync(shotPath, shot.toJPEG(72));
        meter.add("transfer", meter.now() - started);
      }

      const readIcons = cachedVisuals
        ? null
        : startIconRead(() => icons.detect(shotPath, rawPath ? fullSize : undefined));
      const readStarted = meter.now();
      const perceived = await driver
        .perceive(cachedVisuals ? undefined : fullPath)
        .catch(() => null);
      captureHooks.recordPerception(perceived, meter.now() - readStarted, !cachedVisuals);
      // If both native reads fail, let capture withhold the frame. Old text
      // cannot establish whether a field just became password-protected.
      const rawElements = perceived?.elements ?? (await driver.elements());
      const maskFailed =
        !perceived ||
        captureMaskUncertain(perceived.maskStatus) ||
        perceived.uiaStatus === "failed" ||
        perceived.uiaStatus === "timeout" ||
        perceived.uiaStatus === "unavailable";
      const maskElements = maskFailed ? null : (perceived?.maskElements ?? rawElements);
      const frontWindow =
        perceived?.front || rawElements.find((e) => e.scope === "window")?.windowTitle;
      const masks = passwordRectsFromElements(maskElements, display, width, height);
      const controls: HostMarkBox[] = rawElements.map((element) => ({
        name: element.name,
        source: "uia",
        role: element.role,
        scope: element.scope,
        left: (element.x - display.physicalX) * scaleX,
        top: (element.y - display.physicalY) * scaleY,
        w: element.w * scaleX,
        h: element.h * scaleY,
      }));

      let visualBoxes = cachedVisuals;
      let clippedLines: NonNullable<HostCapturePerception["ocrLines"]> = [];
      if (!visualBoxes && readIcons) {
        const ocrStarted = meter.now();
        const lines =
          perceived?.ocrStatus === "unavailable" ||
          perceived?.ocrStatus === "timeout" ||
          perceived?.ocrStatus === "failed"
            ? (perceived.lines ?? [])
            : (perceived?.lines ??
              (await driver
                .ocr(fullPath)
                .catch(() => [])
                .finally(() => meter.add("ocr", meter.now() - ocrStarted))));
        // Most screens have native controls or readable text. Give icon-only
        // surfaces more time, while bounding the cost on an ordinary screen.
        const rich = lines.length >= 3 || controls.some((item) => item.scope === "window");
        const iconStarted = meter.now();
        const iconsFound = await readIcons(rich ? 70 : 500);
        meter.add("icon_wait", meter.now() - iconStarted);
        const iconX = rawPath ? scaleX : 1;
        const iconY = rawPath ? scaleY : 1;
        visualBoxes = lines.map((line) => ({
          name: line.text,
          source: "ocr",
          left: line.x * scaleX,
          top: line.y * scaleY,
          w: line.w * scaleX,
          h: line.h * scaleY,
        }));
        for (const icon of iconsFound) {
          visualBoxes.push({
            name: "icon",
            source: "icon",
            left: icon.left * iconX,
            top: icon.top * iconY,
            w: icon.w * iconX,
            h: icon.h * iconY,
          });
        }
        clippedLines = visualBoxes.flatMap((box, i) =>
          lines[i]?.clipped ? [{ ...box, clipped: true }] : [],
        );
        visualBoxes = withoutOverlayText(visualBoxes, chipArea);
      }
      const sources = hostPerceptionSources(perceived, true);
      if (cachedVisuals) sources.ocr = "complete";
      const ocrLines = (visualBoxes ?? [])
        .filter((box) => box.source === "ocr")
        .map((box) =>
          clippedLines.some((line) => line.left === box.left && line.top === box.top)
            ? { ...box, clipped: true }
            : box,
        );
      // Reapply the fresh password geometry even if the pixels did not
      // change. Never save a masked OCR line in the reusable layer.
      const safeVisuals = unmaskedVisualBoxes(visualBoxes ?? [], masks);
      const visible = [...controls, ...safeVisuals];
      const screenText = readScreenText(visible);
      return {
        marks: mergeMarks(visible, undefined, { width, height }),
        rawElements,
        maskElements,
        ...(perceived?.maskStatus ? { maskStatus: perceived.maskStatus } : {}),
        ...(perceived?.identity ? { identity: perceived.identity } : {}),
        sources,
        ocrLines,
        ...(screenText ? { screenText } : {}),
        ...(frontWindow ? { frontWindow } : {}),
        ...(!masks.uncertain &&
        !masks.rects.length &&
        !clippedLines.length &&
        sources.ocr !== "truncated" &&
        safeVisuals.some((b) => b.source === "ocr")
          ? { visualBoxes: safeVisuals }
          : {}),
      };
    } finally {
      if (needsFiles) {
        unlink(fullPath, () => undefined);
        unlink(shotPath, () => undefined);
      }
    }
  }

  function encodeJpeg(pixels: Buffer, width: number, height: number, detailed?: boolean): Buffer {
    const painted = nativeImage.createFromBitmap(Buffer.from(pixels), { width, height });
    if (detailed) {
      const jpeg = painted.toJPEG(60);
      return jpeg.length > 200_000 ? painted.toJPEG(45) : jpeg;
    }
    let quality = 60;
    let jpeg = painted.toJPEG(quality);
    while (jpeg.length > 140_000 && quality > 28) {
      quality -= 8;
      jpeg = painted.toJPEG(quality);
    }
    return jpeg;
  }

  const observer = createHostObserver({
    driver,
    env: process.env,
    machineId: settings.machineId,
    context: () => ({ runId, revision: latestRevision, epoch: controlEpoch }),
    displays: () => listDisplays(),
    nextGeneration: () => ++captureGeneration,
    overlays: overlayAreas,
    preview: () => {
      const mainWin = options.getMainWindow?.() ?? null;
      return !!mainWin && !mainWin.isDestroyed() && mainWin.isVisible() && !mainWin.isMinimized();
    },
    fullCapture: (display) => capture(display),
    grab: async (rect, display) => {
      if (!settings.optedIn)
        throw new Error("Host control is off, so this computer's screen was not captured.");
      const scale = display.scaleFactor || 1;
      const whole =
        rect.x === display.physicalX &&
        rect.y === display.physicalY &&
        rect.w === Math.max(1, Math.round(display.dipWidth * scale)) &&
        rect.h === Math.max(1, Math.round(display.dipHeight * scale));
      if (!whole) {
        if (process.platform !== "win32" || !grabCooldown.healthy())
          throw new Error("region capture is unavailable");
        const got = await grabNative(rect);
        return {
          pixels: got.pixels,
          width: rect.w,
          height: rect.h,
          ocrPath: HOST_FRAME,
          native: true,
          title: got.title,
          transferMs: got.transferMs,
          release: () => unlink(got.rawPath, () => undefined),
        };
      }
      const shot = await grabScreen(display);
      const size = shot.image.getSize();
      const started = performance.now();
      const pixels = shot.image.toBitmap();
      const path = shot.rawPath ?? join(markDir, `full-${++captureFileId}.jpg`);
      if (!shot.rawPath) {
        mkdirSync(markDir, { recursive: true });
        writeFileSync(path, shot.image.toJPEG(72));
      }
      return {
        pixels,
        width: size.width,
        height: size.height,
        ocrPath: shot.rawPath ? HOST_FRAME : path,
        native: Boolean(shot.rawPath),
        ...(shot.title ? { title: shot.title } : {}),
        transferMs: (shot.transferMs ?? 0) + performance.now() - started,
        release: () => unlink(path, () => undefined),
      };
    },
    codec: {
      resize: (pixels, from, to) =>
        nativeImage
          .createFromBitmap(pixels, from)
          .resize({ width: to.width, height: to.height, quality: "good" })
          .toBitmap(),
      encode: encodeJpeg,
      thumbnail: (pixels, width, height) =>
        nativeImage
          .createFromBitmap(Buffer.from(pixels), { width, height })
          .resize({ width: 220, quality: "good" })
          .toJPEG(36),
    },
  });
  const captureHooks = observer.hooks;

  async function observe(display: HostDisplay): Promise<HostObservedShot> {
    if (!settings.optedIn)
      throw new Error("Host control is off, so this computer's screen was not captured.");
    if (process.platform !== "win32") return capture(display);
    const before = captureGeneration;
    const shot = await observer.observe(display);
    if (captureGeneration !== before && (shot.pixels === "omitted" || shot.cropped)) {
      // A read without a full frame replaces every cached view of the screen.
      lastPerception = null;
      lastEncoded = null;
      cachedElements = null;
    }
    currentObservationId = shot.observationId;
    currentObservation = shot.observation;
    screenMarks.observationId = shot.observationId;
    observed.current = hostObservedView(shot);
    return shot;
  }

  async function handle(request: HostComputerRequest): Promise<void> {
    if (!request.runId || !request.actionId || !request.agentId) return;
    if (request.machineId && request.machineId !== settings.machineId) return;
    if (request.agentId !== settings.masterBotId) return;
    const telemetry = createHostTelemetry();
    const refuse = (message: string, flags: Record<string, unknown> = {}, reason = "refused") => {
      if(request.localReply)return request.localReply({ok:false,inputIssued:false,...flags});
      options.sendGateway({
        type: "hostComputerResult",
        runId: request.runId,
        actionId: request.actionId,
        ok: false,
        protocolVersion: 2,
        ...(request.taskRevision !== undefined ? { taskRevision: request.taskRevision } : {}),
        result: {
          ok: false,
          error: message,
          summary: message,
          verified: false,
          inputIssued: false,
          ...flags,
          telemetry: telemetry.refuse(reason),
        },
      });
    };
    if(live && !request.localReply)return refuse("Gemini Live currently owns this desktop.");
    if (!settings.optedIn || settings.executionMode !== "protected_pc") {
      return refuse(
        "This PC is not enabled. Switch to Protected PC to continue.",
        {},
        "host_disabled",
      );
    }
    if (closedRuns.has(request.runId))
      return refuse("Host run already ended.", { stopped: true }, "run_ended");
    if (request.preview === true && (request.background || previewBlocksRequest(request.args ?? {}))) {
      const preview = await previewRefusal(request.args ?? {});
      return refuse("Preview cannot click, type, launch, or run a command.", preview, "preview");
    }
    if (request.background && typeof request.background === "object") {
      return runInBackground(
        { ...request, runId: request.runId, agentId: request.agentId, actionId: request.actionId },
        refuse,
      );
    }
    if (phase === "paused") return refuse("Host control is paused.", { paused: true }, "host_paused");
    // Reserve before any asynchronous checks. Two simultaneous frames must never
    // both reach the driver, even while browser inspection is in flight.
    const admission = rejectDuplicateHostAction(actionLedger, request.actionId);
    if (!admission.ok) {
      return refuse(admission.error, {
        duplicate: admission.duplicate,
        inputIssued: admission.record !== undefined && admission.record.status !== "pending",
      }, "duplicate_action");
    }
    if (activeActionId) {
      return refuse(
        "A previous action is still in progress. Inspect its result before retrying.",
        {},
        "busy",
      );
    }
    if (runId !== request.runId) {
      closeRun();
      halted = false;
      pauseHeld = false;
      pendingUser = null;
      latestRevision = undefined;
      runId = request.runId;
      agentId = request.agentId;
    }
    if (
      latestRevision !== undefined &&
      (request.taskRevision === undefined || request.taskRevision < latestRevision)
    ) {
      return refuse("This task revision has expired.", { stale: true }, "revision_expired");
    }
    if (latestRevision !== request.taskRevision) {
      latestRevision = request.taskRevision;
      invalidateObservation();
    }
    activeActionId = request.actionId;
    requestMeter = { actionId: request.actionId, meter: telemetry };
    try {
      const activeRequest = { ...request, runId, agentId, actionId: request.actionId };
      await reclaimFromApproval();
      await withHostCdpSession((cdp) => executeRequest(activeRequest, refuse, cdp, telemetry));
    } finally {
      observer.end();
      activeActionId = null;
      if (deferredRaise && approvalHolds.size) raiseForApproval();
    }
  }

  async function runInBackground(
    request: HostComputerRequest & { actionId: string; runId: string; agentId: string },
    refuse: (message: string, flags?: Record<string, unknown>, reason?: string) => void,
  ): Promise<void> {
    const command = typeof request.args?.command === "string" ? request.args.command.trim() : "";
    if (request.args?.action !== "run" || !command || command.length > 20_000) {
      return refuse("A background request needs one command.", { refused: true }, "invalid_request");
    }
    const admission = rejectDuplicateHostAction(actionLedger, request.actionId);
    if (!admission.ok) {
      return refuse(admission.error, {
        duplicate: admission.duplicate,
        inputIssued: admission.record !== undefined && admission.record.status !== "pending",
      }, "duplicate_action");
    }
    const reply = (ok: boolean, result: Record<string, unknown>) =>
      options.sendGateway({
        type: "hostComputerResult",
        runId: request.runId,
        actionId: request.actionId,
        ok,
        protocolVersion: 2,
        ...(typeof request.taskRevision === "number" ? { taskRevision: request.taskRevision } : {}),
        result: { ok, background: true, ...result },
      });
    const step = { action: "run" as const, command };
    const category =
      request.autoAllow === true
        ? relaxedHostRisk(step, settings.confirmCategories)
        : (guardedHostRisk(step) ??
          (gateHostAction({
            category: classifyHostRisk(step),
            enabled: settings.confirmCategories,
            approved: false,
          }).needsConfirmation
            ? classifyHostRisk(step)
            : null));
    const approvalDigest = category
      ? hostApprovalDigest({
          category: String(category),
          action: "run",
          command,
        })
      : "";
    const cleared =
      !category ||
      request.preApproved === true ||
      (request.approved === true &&
        request.approvedCategory === category &&
        approvalDigestMatches(request.approvalDigest, approvalDigest));
    const label = describeHostAction("run", { command: command.replace(/\s+/g, " ") });
    if (!cleared) {
      const changed = request.approved === true && request.approvalDigest && request.approvalDigest !== approvalDigest;
      const summary = changed
        ? "The approved target changed. Confirm the current action again."
        : `Needs confirmation before ${String(category).replaceAll("_", " ")}: ${label}.`;
      reply(false, {
        needsConfirmation: true,
        category,
        approvalDigest,
        summary,
        error: summary,
        pending: step,
        inputIssued: false,
      });
      return;
    }
    const wanted = Number(request.background?.timeoutMs);
    const timeoutMs = Number.isFinite(wanted) ? Math.min(600_000, Math.max(5_000, wanted)) : 180_000;
    const cwd = typeof request.background?.cwd === "string" ? request.background.cwd : undefined;
    const language = request.background?.language;
    const job = { runId: request.runId, agentId: request.agentId, cancelled: false };
    backgroundRuns.set(request.actionId, job);
    rememberHostAction(actionLedger, request.actionId, "issued");
    try {
      const ran = await runHostShell(command, {
        timeoutMs,
        ...(cwd ? { cwd } : {}),
        ...(language === "python" || language === "node" ? { language } : {}),
        cancelled: () =>
          job.cancelled ||
          !settings.optedIn ||
          settings.executionMode !== "protected_pc" ||
          settings.masterBotId !== request.agentId,
      });
      const output = clipShellOutput(ran.output, HOST_RUN_OUTPUT_LIMIT);
      const ok = !ran.timedOut && !ran.cancelled && ran.exitCode === 0;
      const summary = ran.cancelled
        ? "Command was stopped."
        : ran.timedOut
          ? `Command ran longer than ${Math.round(timeoutMs / 1000)}s and was stopped.`
          : `Command exited with code ${ran.exitCode ?? "unknown"}.`;
      if (ok) rememberHostAction(actionLedger, request.actionId, "verified");
      remember(buildHostLogEntry({ at: Date.now(), action: "run", summary: `${label}: ${summary}`, ok }));
      reply(ok, {
        summary,
        ...(ok ? {} : { error: summary }),
        exitCode: ran.exitCode,
        output,
        verified: ok,
        inputIssued: true,
        ...(ran.timedOut ? { commandTimedOut: true } : {}),
        ...(ran.cancelled ? { stopped: true } : {}),
      });
    } finally {
      backgroundRuns.delete(request.actionId);
    }
  }

  async function executeRequest(
    request: HostComputerRequest & { actionId: string; runId: string; agentId: string },
    refuse: (message: string, flags?: Record<string, unknown>, reason?: string) => void,
    browser: HostCdpSession,
    telemetry: HostTelemetryMeter,
  ): Promise<void> {
    const args = request.args ?? {};
    if (request.preview === true && previewBlocksRequest(args)) {
      const preview = await previewRefusal(args);
      return refuse("Preview cannot click, type, launch, or run a command.", preview, "preview");
    }
    const opened = applyTypedOpen(args, defaultOpenCatalog(process.env.USERPROFILE ?? ""));
    if (!opened.ok) return refuse(opened.error, { inputIssued: false }, "open_target");
    const parsed = parseHostRequest(opened.request);
    if (!parsed.ok) return refuse(parsed.error, {}, "invalid_request");
    const steps = parsed.request.action === "batch" ? parsed.request.actions : [parsed.request];
    const usesInput = steps.some(usesHostInput);
    if (usesInput && steps.length > 1 && (request.protocolVersion ?? 1) >= 2) {
      return refuse("Send one input operation per observation.", { stale: true }, "batched_input");
    }
    const only = steps.length === 1 ? steps[0] : undefined;
    const evidence = bindHostRegion(hostEvidenceFromRequest(request), {
      action: only?.action,
      requested: request.observationId,
      current: currentObservationId,
    });
    const revalidating = only?.action === "screenshot" ? evidence?.revalidate : undefined;
    const linkUnsettled = !link.connected || link.paused || link.needsObservation || !!link.inspection;
    // Drags and long documents compare whole frames, and recovery needs a real screenshot.
    const forceFull =
      linkUnsettled ||
      !!revalidating ||
      steps.some((step) => step.action === "drag" || step.action === "read_document");
    observer.begin({ evidence, telemetry, browser, forceFull });
    const epoch = controlEpoch;
    const interrupted = () =>
      epoch !== controlEpoch ||
      halted ||
      pauseHeld ||
      !settings.optedIn ||
      settings.masterBotId !== request.agentId;
    const interruptedResult = () => {
      const issued = actionLedger.records.get(request.actionId)?.status === "issued";
      invalidateObservation();
      return refuse("Host control was interrupted. Inspect the destination before retrying.", {
        inputIssued: issued,
        ...(closedRuns.has(request.runId) ? { stopped: true } : { paused: true }),
        ...(!link.connected ? { disconnected: true } : {}),
      }, "interrupted");
    };
    const seen = observer.current();
    const boundSeen = usesInput && seen?.target && seen.observationId === currentObservationId ? seen : null;
    let liveIdentity: HostFrontIdentity | null = null;
    if (boundSeen) {
      liveIdentity = await observer.identity().catch((error) => {
        if (isHostDisconnectError(error)) throw error;
        return { title: "", token: "" };
      });
    }
    const front =
      liveIdentity && liveIdentity.title
        ? liveIdentity.title
        : usesInput && process.platform === "win32"
          ? await driver.frontWindow().catch((error) => {
              if (isHostDisconnectError(error)) throw error;
              return "";
            })
          : undefined;
    if (interrupted()) return interruptedResult();
    const mismatch = hostInputMismatch({
      ...(boundSeen?.target && liveIdentity
        ? {
            windowToken: liveIdentity.token,
            documentToken: liveIdentity.document ?? "",
            observedDocumentToken: boundSeen.target.identity.document ?? "",
            epoch: controlEpoch,
            observedEpoch: boundSeen.context.epoch,
          }
        : {}),
      ...(seen?.cropped && seen.observationId === currentObservationId ? { cropped: true } : {}),
      steps,
      runId,
      observation: currentObservation,
      frame,
      displays: listDisplays(),
      markObservationId: screenMarks.observationId,
      observedRevision,
      taskRevision: request.taskRevision,
      observationId: request.observationId,
      protocolVersion: request.protocolVersion,
      frontWindow: front,
    });
    if (mismatch)
      return refuse(`${mismatch} Take a fresh screenshot.`, { stale: true }, "stale_observation");
    if (boundSeen) observer.bindTarget();
    action = describeHostAction(String(args.action ?? "screenshot"), args);
    if (front && request.autoAllow !== true) {
      const sensitive = await browser.inspectSensitive(front).catch(() => ({
        sensitive: false,
        reason: null,
        detail: "",
      }));
      if (interrupted()) return interruptedResult();
      if (sensitive.sensitive && sensitive.reason) {
        pauseHeld = true;
        driver.stop();
        setPhase("paused");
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
            inputIssued: false,
            paused: true,
            sensitiveGatePaused: true,
            humanTakeoverRequired: true,
            sensitiveReason: sensitive.reason,
            skipScreenshot: true,
            summary: `Paused: ${sensitive.detail || sensitive.reason}`,
            error: `Paused: ${sensitive.detail || sensitive.reason}`,
            telemetry: telemetry.refuse("sensitive_gate"),
          },
        });
        return;
      }
    }
    if (phase === "idle" || phase === "off") pauseHeld = false;
    const wasMinimizedBefore = minimizedMainForRun;
    if (settings.optedIn && phase !== "paused") {
      setPhase("controlling");
      startPerception();
    } else emitStatus();
    if (!wasMinimizedBefore && minimizedMainForRun) {
      await sleep(160);
    }
    if (interrupted()) return interruptedResult();
    if(!request.localReply)options.sendGateway({
      type: "hostComputerProgress",
      agentId: request.agentId,
      runId: request.runId,
      actionId: request.actionId,
      label: action,
    });
    const answer = (result: Record<string, unknown>) => {
      options.sendGateway({
        type: "hostComputerResult",
        runId: request.runId,
        actionId: request.actionId,
        ok: true,
        protocolVersion: 2,
        observationId: currentObservationId,
        ...(typeof request.taskRevision === "number" ? { taskRevision: request.taskRevision } : {}),
        ...(currentObservation ? { observation: currentObservation } : {}),
        result: {
          ...hostObservationPayload(
            { ok: true, ...result, frontWindow: currentObservation?.window?.title ?? "" },
            observer.current(),
            null,
          ),
          inputIssued: false,
          observationId: currentObservationId,
          telemetry: telemetry.finish(),
        },
      });
    };
    if (revalidating && !linkUnsettled && frame && currentObservationId === revalidating) {
      const checked = await observer.revalidate(revalidating, only?.display);
      if (interrupted()) return interruptedResult();
      if (checked.fresh) {
        return answer({
          summary: "The earlier observation is still current.",
          unchanged: true,
          revalidated: { observationId: revalidating, fresh: true },
        });
      }
    }
    const continuation = only?.action === "screenshot" ? hostTextContinuationOf(args) : null;
    if (continuation && !revalidating) {
      if (linkUnsettled || !frame || observer.current()?.observationId !== currentObservationId) {
        return refuse(
          "That text continuation is no longer valid. Take a fresh screenshot.",
          { stale: true },
          "continuation_expired",
        );
      }
      const next = await observer.continueText(continuation);
      if (interrupted()) return interruptedResult();
      if (!next.ok) return refuse(next.error, { stale: true }, "continuation_expired");
      currentObservation = next.observation;
      return answer({
        summary: next.continuation
          ? "Read the next part of the screen text. More remains."
          : "Read the rest of the screen text.",
        screenText: next.text,
        textCoverage: "partially_read",
      });
    }
    let inputIssued = false;
    let targetLost = false;
    const ensureActive = () => {
      if (interrupted()) throw new Error("Host control was interrupted.");
    };
    const checkTarget = async () => {
      ensureActive();
      if (boundSeen) {
        const lost = await observer.checkTarget();
        if (lost) {
          targetLost = true;
          throw new Error(`${lost} Take a fresh screenshot.`);
        }
      } else if (front) {
        let title = "";
        try {
          title = await driver.frontWindow();
        } catch (error) {
          if (isHostDisconnectError(error)) throw error;
        }
        if (title.trim() !== front.trim()) {
          targetLost = true;
          throw new Error("The foreground window changed before input. Take a fresh screenshot.");
        }
        const seen = continuousPerceptionEnabled() ? perceptionBuffer.current() : null;
        if (seen && observedControls && seen.controls !== observedControls) {
          targetLost = true;
          throw new Error("The visible controls changed before input. Take a fresh screenshot.");
        }
      }
      ensureActive();
    };
    const issued = () => {
      ensureActive();
      inputIssued = true;
      observer.noteInput();
      rememberHostAction(actionLedger, request.actionId, "issued");
    };
    // The target may have moved since the last screenshot even if the window title is identical.
    if (usesInput) invalidateElementsCache();
    const execState: HostExecState = {
      optedIn: settings.optedIn,
      master: true,
      phase,
      mouseSpeed: settings.mouseSpeed,
      pointerSpace: driver.pointerSpace,
      confirmCategories: request.localReply ? [...CONFIRM_CATEGORIES] : settings.confirmCategories,
      ...(request.autoAllow === true ? { relaxedGate: true } : {}),
      ...(request.preApproved === true ? { preApproved: true } : {}),
      approved: request.approved === true,
      ...(isCategory(request.approvedCategory)
        ? { approvedCategory: request.approvedCategory }
        : {}),
      ...(typeof request.approvalDigest === "string" && request.approvalDigest
        ? { approvalDigest: request.approvalDigest }
        : {}),
      displays: listDisplays(),
      frame,
      hash,
      recent: recentClicks,
      marks: screenMarks,
      captureGeneration,
      uncertainWrite,
      documentRead,
      geometry,
      link,
      observed,
      ...(evidence ? { evidence } : {}),
      ...(request.observationId ? { observationId: request.observationId } : {}),
      halted: interrupted,
      pollUser: () => {
        const kind = pendingUser;
        pendingUser = null;
        return kind;
      },
    };
    let thumbnail = "";
    let lastShot: HostObservedShot | null = null;
    let result: Awaited<ReturnType<typeof executeHostRequest>>;
    try {
      result = await executeHostRequest(
        request.localReply ? args : applyCoordinateProfileToRequest(
          args,
          execState.frame,
          process.env.AGENTOS_HOST_COORD_MODEL ?? "",
        ),
        execState,
        {
        capture: async (display) => {
          ensureActive();
          const shot = await observe(display);
          ensureActive();
          lastShot = shot;
          observedRevision = request.taskRevision;
          thumbnail = shot.thumb.toString("base64");
          return {
            jpegBase64: shot.jpeg.toString("base64"),
            width: shot.width,
            height: shot.height,
            hash: shot.hash ?? frameSample(shot.jpeg),
            marks: shot.marks,
            generation: shot.generation,
            ...(shot.observationId ? { observationId: shot.observationId } : {}),
            ...(shot.rawElements ? { rawElements: shot.rawElements } : {}),
            ...(shot.screenText ? { screenText: shot.screenText } : {}),
            ...(shot.frontWindow ? { frontWindow: shot.frontWindow } : {}),
            ...(shot.identity ? { identity: shot.identity } : {}),
            ...(shot.sources ? { sources: shot.sources } : {}),
            pixels: shot.pixels,
            ...(shot.cropped ? { cropped: true } : {}),
            ...(shot.textCoverage ? { textCoverage: shot.textCoverage } : {}),
          };
        },
        pointer: async () => {
          const cursor = screen.getCursorScreenPoint();
          const pointer =
            driver.pointerSpace === "physical" ? screen.dipToScreenPoint(cursor) : cursor;
          return { x: pointer.x, y: pointer.y, dipX: cursor.x, dipY: cursor.y };
        },
        move: async (path, delayMs) => {
          await checkTarget();
          for (const point of path) {
            ensureActive();
            commanded = { x: point.dipX, y: point.dipY };
            commandedAt = Date.now();
            showGhost(point.dipX, point.dipY);
            await driver.move(point.x, point.y);
            if (delayMs) await sleep(delayMs);
          }
        },
        button: async (button, count) => {
          await checkTarget();
          issued();
          invalidateElementsCache();
          const now = Date.now();
          botTypedAt = now;
          botClickedAt = now;
          await driver.button(button, count);
        },
        uiaAct: async (input) => {
          await checkTarget();
          invalidateElementsCache();
          const fromCdp = (cdp: Awaited<ReturnType<HostCdpSession["act"]>>, used: string) => {
            if (!cdp) return null;
            if (cdp.ok) {
              return { ok: true, used, disposition: "ok" as const, issued: true, backend: "cdp" as const };
            }
            const disposition =
              cdp.disposition ??
              (cdp.uncertain ? "unknown" : cdp.blocked ? "blocked" : "unsupported");
            if (disposition === "unsupported") return null;
            return {
              ok: false,
              used: disposition,
              disposition,
              issued: cdp.issued === true || disposition === "unknown",
              summary: cdp.summary,
              backend: "cdp" as const,
            };
          };
          if (front && hostBrowserCdpEnabled() && looksLikeChromiumWindow(front)) {
            if (input.pattern === "invoke") {
              const mapped = fromCdp(
                await browser.act(front, { action: "click", element: input.name }, async () => {
                  await checkTarget();
                  issued();
                }),
                "invoke",
              );
              if (mapped) return mapped;
            }
            if (input.pattern === "setvalue") {
              const mapped = fromCdp(
                await browser.act(
                  front,
                  {
                    action: "type",
                    element: input.name,
                    ...(input.value !== undefined ? { text: input.value } : {}),
                  },
                  async () => {
                    await checkTarget();
                    issued();
                  },
                ),
                "setvalue",
              );
              if (mapped) return mapped;
            }
          }
          await checkTarget();
          try {
            const result = await driver.uiaAct(input);
            if (
              result.ok ||
              result.issued ||
              result.disposition === "unknown" ||
              result.used === "unknown"
            ) {
              issued();
            }
            return { ...result, backend: "uia" as const };
          } catch (error) {
            issued();
            const message = error instanceof Error ? error.message : String(error);
            return {
              ok: false,
              used: "unknown",
              disposition: "unknown" as const,
              issued: true,
              summary: message,
              backend: "uia" as const,
            };
          }
        },
        drag: async (path, delayMs) => {
          await checkTarget();
          issued();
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
          await checkTarget();
          issued();
          invalidateElementsCache();
          await driver.scroll(dx, dy);
        },
        typeText: async (text) => {
          await checkTarget();
          issued();
          invalidateElementsCache();
          botTypedAt = Date.now();
          await driver.typeText(text);
        },
        key: async (tokens) => {
          await checkTarget();
          issued();
          invalidateElementsCache();
          botTypedAt = Date.now();
          await driver.key(tokens);
        },
        windows: () => driver.windows(),
        frontWindow: () => driver.frontWindow(),
        focusWindow: async (id) => {
          issued();
          invalidateElementsCache();
          await driver.focusWindow(id);
        },
        launchApp: async (target) => {
          issued();
          invalidateElementsCache();
          return await driver.launchApp(target);
        },
        displays: () => listDisplays(),
        ...(driver.releaseInput
          ? { releaseInput: () => driver.releaseInput?.() ?? Promise.resolve() }
          : {}),
        ...(process.platform === "win32"
          ? {
              elements: () => readElements(),
              ...(driver.frontIdentity ? { frontIdentity: () => observer.identity() } : {}),
              ...(driver.elementsTruncated ? { elementsTruncated: () => listedTruncated } : {}),
              ...(driver.findElements
                ? {
                    findElements: (name: string) =>
                      driver.findElements?.(name) ??
                      Promise.resolve({ elements: [], complete: false }),
                  }
                : {}),
              ...(driver.launchedApp ? { launchedApp: () => driver.launchedApp?.() ?? null } : {}),
              ...(driver.windowsAt
                ? {
                    windowsAt: (points: Array<{ x: number; y: number }>) =>
                      driver.windowsAt?.(points) ?? Promise.resolve(points.map(() => null)),
                  }
                : {}),
              ...(driver.readField
                ? {
                    readField: (target?: { name?: string; x?: number; y?: number }) =>
                      driver.readField?.(target) ?? Promise.resolve(null),
                  }
                : {}),
              nameAt: (x: number, y: number) => driver.nameAt(x, y),
              windowAt: (x: number, y: number) => driver.windowAt(x, y),
              ...(driver.scrollPanes
                ? { scrollPanes: () => driver.scrollPanes?.() ?? Promise.resolve([]) }
                : {}),
              ...(driver.scrollPane
                ? {
                    scrollPane: async (
                      id: string,
                      fraction: number,
                      axis?: "vertical" | "horizontal",
                    ) => {
                      await checkTarget();
                      issued();
                      invalidateElementsCache();
                      return (await driver.scrollPane?.(id, fraction, axis)) ?? false;
                    },
                  }
                : {}),
              ...(driver.readPane
                ? { readPane: (id: string) => driver.readPane?.(id) ?? Promise.resolve([]) }
                : {}),
              ...(driver.elementsAt
                ? {
                    elementsAt: (x: number, y: number) =>
                      driver.elementsAt?.(x, y) ?? Promise.resolve([]),
                  }
                : {}),
            }
          : {}),
        runCommand: async (command, timeoutMs) => {
          issued();
          invalidateElementsCache();
          const open = process.platform === "win32" ? simpleUrlOpen(command) : null;
          if (open) {
            try {
              await driver.openUrl(open.url, open.browser);
              return { exitCode: 0, output: "", timedOut: false };
            } catch (error) {
              if (isHostDisconnectError(error)) throw error;
              throw new Error(
                "Could not confirm the browser launch. Inspect open windows before retrying.",
              );
            }
          }
          return await runHostShell(command, { timeoutMs, cancelled: interrupted });
        },
        wait: (ms) => sleep(ms),
        ...(process.platform === "win32" && grabCooldown.healthy()
          ? {
              settleScreen: async (
                displayIndex: number,
                _previous: string | null,
                maxMs: number,
              ) => {
                const display = execState.displays.find((item) => item.index === displayIndex);
                if (!display) return;
                const scale = display.scaleFactor || 1;
                return await driver.settle(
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
    } catch (error) {
      if (!isHostDisconnectError(error)) throw error;
      pauseForDisconnect("Paused — the host helper disconnected");
      const issuedNow = actionLedger.records.get(request.actionId)?.status === "issued";
      return refuse("The host helper disconnected. Inspect the destination before retrying.", {
        disconnected: true,
        paused: true,
        inputIssued: issuedNow,
      }, "disconnected");
    }
    if (interrupted()) return interruptedResult();
    if (targetLost) {
      invalidateObservation();
      return refuse("The foreground window changed. Take a fresh screenshot.", {
        stale: true,
        inputIssued,
      }, "target_changed");
    }
    frame = result.frame;
    hash = result.hash;
    if (result.sensitiveGatePaused && result.sensitiveReason) {
      pauseHeld = true;
      driver.stop();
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
    if (result.disconnected) {
      pauseForDisconnect(result.error || result.summary || "Paused — the host helper disconnected");
    } else if (result.paused) {
      pendingUser = result.takeover ?? "mouse";
      pauseHeld = true;
      driver.stop();
      if (phase === "controlling") setPhase("paused");
      options.sendGateway({ type: "pause", agentId: request.agentId, runId: request.runId });
    }
    if (result.stopped) stopSession();
    remember(
      buildHostLogEntry({
        at: Date.now(),
        action: String(args.action ?? "host"),
        summary: result.summary,
        ok: result.ok,
        ...(thumbnail ? { thumbnail } : {}),
      }),
    );
    if (thumbnail && !request.localReply) {
      options.sendGateway({
        type: "hostComputerProgress",
        agentId: request.agentId,
        runId: request.runId,
        actionId: request.actionId,
        label: result.summary.slice(0, 120),
        thumbnail: thumbnail.slice(0, 48_000),
      });
    }
    if (result.verified === true) rememberHostAction(actionLedger, request.actionId, "verified");
    const { frame: _frame, hash: _hash, completed, pending, ...payload } = result;
    const safeEvidence = result.ok && !result.paused && !result.skipScreenshot;
    if(request.localReply){
      request.localReply({ok:safeEvidence, verified:result.verified===true,inputIssued});
      return;
    }
    const frontNow = safeEvidence
      ? String(payload.frontWindow ?? currentObservation?.window?.title ?? "")
      : "";
    let table: unknown;
    let draftText: string | undefined;
    const needs = hostEnrichmentNeeds(evidence, {
      action: String(args.action ?? ""),
      front: frontNow,
      chromium: looksLikeChromiumWindow(frontNow),
    });
    const enrichStarted = telemetry.now();
    if (needs.table && frontNow) {
      const read = await readHostInvoices(frontNow, { ocr: screenMarks.list }).catch(() => null);
      if (read?.table) table = read.table;
    }
    if (needs.draft && frontNow && driver.readField) {
      const field = await driver.readField().catch(() => null);
      if (field && !field.isPassword) draftText = field.value;
    }
    if ((needs.table || needs.draft) && frontNow) {
      telemetry.add("enrich", telemetry.now() - enrichStarted);
    }
    if (epoch !== controlEpoch) return interruptedResult();
    const latest = observer.current();
    const body = hostObservationPayload(
      payload,
      safeEvidence && latest?.observationId === currentObservationId ? latest : null,
      safeEvidence ? lastShot : null,
    );
    options.sendGateway({
      type: "hostComputerResult",
      runId: request.runId,
      actionId: request.actionId,
      ok: result.ok,
      protocolVersion: 2,
      ...(safeEvidence && currentObservationId ? { observationId: currentObservationId } : {}),
      ...(typeof request.taskRevision === "number" ? { taskRevision: request.taskRevision } : {}),
      ...(safeEvidence && currentObservation ? { observation: currentObservation } : {}),
      result: {
        ...body,
        telemetry: telemetry.finish(result.telemetry),
        ...(revalidating ? { revalidated: { observationId: revalidating, fresh: false } } : {}),
        inputIssued,
        ...(safeEvidence && currentObservationId ? { observationId: currentObservationId } : {}),
        ...(pending ? { pending } : {}),
        ...(completed.length ? { completed } : {}),
        ...(table ? { table } : {}),
        ...(draftText !== undefined ? { draftText } : {}),
      },
    });
  }

  async function captureMaskedDesktopFrame(): Promise<
    | { ok: true; masked: true; data: string; width: number; height: number }
    | { ok: false; error: string }
  > {
    if (!settings.optedIn) return { ok: false, error: "host control is off" };
    const display = listDisplays().find((item) => item.primary) ?? listDisplays()[0];
    if (!display) return { ok: false, error: "no display is available" };
    try {
      const shot = await grabScreen(display);
      const source = shot.image;
      const size = source.getSize();
      const scale = Math.min(1, 1280 / Math.max(size.width, size.height, 1));
      const image =
        scale < 1
          ? source.resize({
              width: Math.max(1, Math.round(size.width * scale)),
              height: Math.max(1, Math.round(size.height * scale)),
            })
          : source;
      const frameSize = image.getSize();
      const bitmap = image.toBitmap();
      const elements = await driver.elements();
      const rects = passwordRectsFromElements(elements, display, frameSize.width, frameSize.height);
      const encoded = encodeRedactedCapture({
        bitmap,
        width: frameSize.width,
        height: frameSize.height,
        rects,
        maskFn: maskHostPasswordRects,
        thumbnailConsumer: false,
        encodeThumbnail: () => Buffer.alloc(0),
        encodeScreenshot: (pixels, width, height) => encodeJpeg(Buffer.from(pixels), width, height),
      });
      let jpeg = encoded.ok ? encoded.screenshot : undefined;
      if(jpeg && jpeg.length>120000){
        const masked=nativeImage.createFromBuffer(jpeg);
        if(!masked.isEmpty()){
          for(const quality of [65,50,35]){
            jpeg=masked.toJPEG(quality);
            if(jpeg.length<=120000)break;
          }
        }
      }
      const allowed = maskedFrameMayLeave({
        maskOk: Boolean(encoded.ok && jpeg && jpeg.length > 0),
        jpegBytes: jpeg?.length ?? 0,
      });
      if (!allowed.ok || !jpeg) {
        return allowed.ok ? { ok: false, error: "masked screen frame is missing" } : allowed;
      }
      return {
        ok: true,
        masked: true,
        data: jpeg.toString("base64"),
        width: frameSize.width,
        height: frameSize.height,
      };
    } catch {
      return { ok: false, error: "masked screen capture failed" };
    }
  }

  async function previewRefusal(args: unknown): Promise<Record<string, unknown>> {
    const captured = await captureMaskedDesktopFrame();
    const shown = previewCaptureResult(captured, lastPreviewFrame);
    if (shown.frame && !shown.stale) lastPreviewFrame = shown.frame;
    return {
      previewed: true,
      predicted: previewPrediction(args),
      inputIssued: false,
      ...(shown.frame
        ? {
            image: { data: shown.frame.data, mediaType: "image/jpeg" },
            previewWidth: shown.frame.width,
            previewHeight: shown.frame.height,
            ...(shown.stale ? { stale: true } : {}),
          }
        : {}),
      ...(shown.error && !shown.frame ? { previewError: shown.error } : {}),
    };
  }

  async function maskedLiveFrame(): Promise<
    | { ok: true; masked: true; data: string; width: number; height: number }
    | { ok: false; error: string }
  > {
    const gate = liveScreenGate(process.env, settings.optedIn);
    if (!gate.ok) return gate;
    return captureMaskedDesktopFrame();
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
        closeRun();
        driver.stop();
        stopPerception();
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
      if (settings.masterBotId !== botId && (phase === "controlling" || phase === "paused")) {
        stopSession();
      }
      settings.masterBotId = typeof botId === "string" && botId ? botId : null;
      persist();
      publishState();
      emitStatus();
      return state();
    });
    const mainOnly=(event:Electron.IpcMainInvokeEvent)=>{
      if(event.sender!==options.getMainWindow?.()?.webContents || event.senderFrame!==event.sender.mainFrame)
        throw new Error("Only the main desktop window may use Live Control.");
    };
    const allowed=(agent:string)=>process.platform==="win32"&&process.env.AGENTOS_GEMINI_LIVE==="1"&&
      settings.optedIn && settings.executionMode==="protected_pc" && agent && settings.masterBotId===agent &&
      !settings.policyRules.some(rule=>rule.effect==="deny");
    const touch=(s:NonNullable<typeof live>)=>{
      clearTimeout(s.timer);
      s.timer=setTimeout(()=>{if(live===s)stopSession()},15000);
    };
    ipcMain.handle("live:arm",async(event,agent:string)=>{
      mainOnly(event);
      if(!allowed(agent))throw new Error("Select the master bot and enable On My PC. Live Control requires Windows and no conflicting deny rules.");
      if(arming||live||activeActionId||phase!=="idle")throw new Error("Finish the current PC task first.");
      arming=true;
      try{
        const answer=await dialog.showMessageBox({
          type:"question",title:"Gemini Live Control",message:"Let Gemini use your mouse and keyboard?",
          detail:"This call shares your primary screen and microphone. Switch to the target app before speaking. Use Stop or press Esc twice to end control. Do not dictate secrets.",
          buttons:["Cancel","Allow this call"],defaultId:0,cancelId:0
        });
        if(answer.response!==1||!allowed(agent)||activeActionId||phase!=="idle"||event.sender.isDestroyed())
          throw new Error("Control was not started.");
        closeRun();
        const id="live-"+randomUUID();
        live={id,agent,busy:false,calls:new Set(),frames:new Map()};
        runId=id;agentId=agent;latestRevision=1;halted=false;pauseHeld=false;pendingUser=null;
        action="Gemini Live · listening";
        event.sender.setBackgroundThrottling(false);
        touch(live);
        setPhase("controlling");
        await sleep(300);
        if(live?.id!==id)throw new Error("Control stopped.");
        return id;
      }finally{arming=false;}
    });
    ipcMain.handle("live:disarm",(event,id:string)=>{
      mainOnly(event);
      if(live && live.id===id)stopSession();
    });
    ipcMain.handle("live:frame",async(event,id:string)=>{
      mainOnly(event);
      const s=live;
      if(!s||id!==s.id||!allowed(s.agent)||phase!=="controlling")throw new Error("Control stopped.");
      touch(s);
      if(s.busy)return null;
      const target=await elementsTarget();
      const display=listDisplays().find(d=>d.primary);
      const captured=await maskedLiveFrame();
      if(!captured.ok)throw new Error(captured.error);
      if(!target||!display||target!==await elementsTarget()||live!==s||s.busy)return null;
      const frameId=randomUUID();
      s.frames.set(frameId,{target,display:JSON.stringify(display),time:Date.now(),image:captured.data});
      for(const [key,f] of s.frames)if(Date.now()-f.time>4500)s.frames.delete(key);
      return {...captured,frameId};
    });
    ipcMain.handle("live:act",async(event,id:string,proposal:LiveProposal):Promise<LiveOutcome>=>{
      mainOnly(event);
      const s=live;
      const seen=s?.frames.get(proposal?.frameId);
      if(!s||s.id!==id||s.busy||!seen||!allowed(s.agent)||!proposal.callId||s.calls.has(proposal.callId)||
        s.calls.size>=200||!liveAction(proposal.args,1,1))return "blocked";
      s.busy=true;s.frames.clear();s.calls.add(proposal.callId);
      const display=listDisplays().find(d=>d.primary);
      const valid=async()=>{
        const target=await elementsTarget();
        return live===s && allowed(s.agent) && runId===s.id && phase==="controlling" && !halted && !pauseHeld &&
          Date.now()-seen.time<4500 && target===seen.target && display && seen.display===JSON.stringify(listDisplays().find(d=>d.primary));
      };
      const execute=async(args:Record<string,unknown>,observationId?:string)=>{
        let reply:Record<string,unknown>={ok:false};
        await handle({type:"hostComputerRequest",runId:s.id,agentId:s.agent,actionId:randomUUID(),
          args,protocolVersion:2,taskRevision:1,observationId,localReply:result=>{reply=result;}});
        return reply;
      };
      try{
        if(!display || !await valid())return "blocked";
        const observed=await execute({action:"screenshot",display:display.index});
        if(!observed.ok || !currentObservationId || !frame || frame.displayId!==display.id || !await valid())return "blocked";
        const step=liveAction(proposal.args,frame.imageWidth,frame.imageHeight);
        if(!step)return "blocked";
        // Window identity alone cannot detect a dialog replacing a button in the same app.
        if(typeof step.x==="number" && typeof step.y==="number"){
          const now=await maskedLiveFrame();
          if(!now.ok || !await valid())return "blocked";
          const point=liveAction(proposal.args,now.width,now.height);
          if(!point || typeof point.x!=="number" || typeof point.y!=="number")return "blocked";
          const rect={x:Math.max(0,point.x-16),y:Math.max(0,point.y-16),width:Math.min(32,now.width),height:Math.min(32,now.height)};
          rect.x=Math.min(rect.x,now.width-rect.width);
          rect.y=Math.min(rect.y,now.height-rect.height);
          const patch=(data:string)=>nativeImage.createFromBuffer(Buffer.from(data,"base64")).crop(rect).toBitmap();
          const before=patch(seen.image),after=patch(now.data);
          if(!before.length||before.length!==after.length)return "blocked";
          let changed=0;
          for(let i=0;i<before.length;i++)if(Math.abs(before[i]!-after[i]!)>25)changed++;
          if(changed>before.length*0.06)return "blocked";
        }
        const result=await execute(step,currentObservationId);
        if(result.ok && result.verified)return "verified";
        return result.inputIssued?"unverified":"blocked";
      }finally{
        s.busy=false;
        if(live===s){action="Gemini Live · listening";paintChip();}
      }
    });
    ipcMain.handle("live:maskedScreen", () => maskedLiveFrame());
    ipcMain.handle("host:stop", () => {
      const next = reduceKillSwitch(killState, { type: "stop" });
      killState = next.state;
      stopBackground(true);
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
      if (mode === "protected_pc" && !settings.optedIn) {
        return state();
      }
      settings.executionMode = mode;
      if (mode === "sandbox" && settings.optedIn) {
        settings.optedIn = false;
        closeRun();
        driver.stop();
        stopPerception();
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
    maskedLiveFrame,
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
    holdForApproval,
    releaseApproval,
    onGatewayLost: () => {
      stopBackground(false);
      clearApprovalHolds();
      pauseForDisconnect("Paused — the desktop lost the gateway");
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
        // A network request must never enter the in-process Live reply path.
        const remoteRequest = { ...(frameMessage as HostComputerRequest) };
        delete remoteRequest.localReply;
        void handle(remoteRequest).catch((error) => {
          const request = frameMessage as HostComputerRequest;
          const message = error instanceof Error ? error.message : String(error);
          if (isHostDisconnectError(error)) {
            pauseForDisconnect("Paused — the host helper disconnected");
          }
          if (request.runId && request.actionId) {
            options.sendGateway({
              type: "hostComputerResult",
              runId: request.runId,
              actionId: request.actionId,
              ok: false,
              result: {
                ok: false,
                error: message,
                summary: message,
                inputIssued:
                  actionLedger.records.get(request.actionId)?.status === "issued" ||
                  actionLedger.records.get(request.actionId)?.status === "verified",
                ...(typeof request.taskRevision === "number"
                  ? { taskRevision: request.taskRevision }
                  : {}),
                ...(isHostDisconnectError(error) ? { disconnected: true, paused: true } : {}),
                telemetry: (requestMeter && requestMeter.actionId === request.actionId
                  ? requestMeter.meter
                  : createHostTelemetry()
                ).refuse(isHostDisconnectError(error) ? "disconnected" : "host_error"),
              },
            });
          }
        });
        return;
      }
      if (
        (frameMessage.type === "settled" || frameMessage.type === "error") &&
        "runId" in frameMessage &&
        typeof frameMessage.runId === "string"
      ) {
        stopBackground(false, frameMessage.runId);
      }
      if (
        (frameMessage.type === "settled" || frameMessage.type === "error") &&
        "runId" in frameMessage &&
        frameMessage.runId === runId
      ) {
        closeRun();
        if (phase !== "off") setPhase(settings.optedIn ? "idle" : "off");
      }
    },
    onRunFinished: (finished) => {
      if (finished) stopBackground(false, finished);
      if (finished && finished === runId && phase !== "off") {
        closeRun();
        setPhase(settings.optedIn ? "idle" : "off");
      }
    },
    destroy: () => {
      for(const method of ["live:arm","live:disarm","live:act","live:frame","live:maskedScreen"])ipcMain.removeHandler(method);
      stopBackground(false);
      closeRun();
      clearApprovalHolds();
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
