import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { OAUTH_SERVICES, type OAuthService } from "./oauth-services";
import { appendFile, writeFile } from "node:fs/promises";
import { release } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import {
  BrowserWindow,
  Notification,
  app,
  ipcMain,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron";
import WebSocket from "ws";
import { installCompanionSession } from "./companion-session";
import { perfLogLine } from "./perf-log";
import { type CrashKind, formatCrashLine } from "./crash-report";
import { nativeWindowTokens } from "./design/tokens";
import { isLibraryRevealPath, registerFileLibraryIpc } from "./file-library-ipc";
import {
  approvalKey,
  incomingApprovalSignal,
  outgoingApprovalSignal,
  raiseWindow,
} from "./approval-attention";
import { type HostSession, createHostSession } from "./host-session";
import { registerLibraryIpc } from "./library-ipc";
import { type LocalMachineAccess, runLocalCommand } from "./local-daemon";
import { registerOnboardingIpc } from "./onboarding-ipc";
import { PetWindow } from "./pet/PetWindow";
import { createAppIcon } from "./pet/icon";
import {
  type GlassChrome,
  type WindowMaterial,
  parseWindowMaterial,
  resolveWindowChrome,
} from "./window-material";
import { type WindowState, parseWindowState } from "./window-state";

const SESSION_URL = "https://session.agentos.desktop";

/** GPU processes thrash under a hypervisor and make the whole window feel stuck. */
function disableGpuInVirtualMachine(): void {
  if (process.env.AGENTOS_DISABLE_GPU === "0") return;
  let virtual = process.env.AGENTOS_DISABLE_GPU === "1";
  if (!virtual && process.platform === "linux") {
    try {
      virtual = readFileSync("/proc/cpuinfo", "utf8").includes("hypervisor");
    } catch {
      virtual = false;
    }
  }
  if (!virtual) return;
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
}

disableGpuInVirtualMachine();
const RECONNECT_CAP_MS = 30_000;

let windowRef: BrowserWindow | null = null;
let gatewayBase = "";
let bearerToken = "";
let socket: WebSocket | null = null;
let connectionGeneration = 0;
let userDisconnected = true;
let quitting = false;
let reconnectAttempt = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let vncSocket: WebSocket | null = null;
let vncEpoch = 0;
const localPolicy = new Map<string, LocalMachineAccess>();
const sessionAllow = new Set<string>();
const pendingLocal = new Map<string, (decision: "allow" | "deny" | "allow_session") => void>();
let installUpdate: (() => void) | null = null;
let petWindowRef: PetWindow | null = null;
let hostSession: HostSession | null = null;

/** Bring the chat window forward so a pending approval is seen at once. */
function surfaceApproval(key: string, runId: string): void {
  if (hostSession) hostSession.holdForApproval(key, runId);
  else raiseWindow(windowRef);
}

function noteApprovalReply(frame: unknown): void {
  const signal = outgoingApprovalSignal(frame);
  if (signal?.kind === "answered") hostSession?.releaseApproval(signal);
  else if (signal?.kind === "ended") hostSession?.releaseApproval({ runId: signal.runId });
}

function sendGateway(frame: unknown): boolean {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(frame));
  return true;
}

function localResult(
  runId: string,
  actionId: string,
  stdout: string,
  stderr: string,
  exitCode: number,
): void {
  sendGateway({ type: "localExecResult", runId, actionId, stdout, stderr, exitCode });
}

let requestedMaterial: WindowMaterial = "transparent";
let windowUsesTransparency = false;

function glassSettingsPath(): string {
  return join(app.getPath("userData"), "glass-settings.json");
}

function readRequestedMaterial(): WindowMaterial {
  try {
    const parsed = JSON.parse(readFileSync(glassSettingsPath(), "utf8")) as { material?: unknown };
    const stored = parseWindowMaterial(parsed.material);
    if (stored === "mica" || stored === null) return "transparent";
    return stored;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[desktop] glass settings unavailable", error);
    return "transparent";
  }
}

function currentChrome(): GlassChrome {
  return resolveWindowChrome({
    platform: process.platform,
    release: release(),
    requested: requestedMaterial,
    reducedTransparency: nativeTheme.prefersReducedTransparency,
    theme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
  });
}

function applyChrome(win: BrowserWindow): GlassChrome {
  const chrome = currentChrome();
  if (chrome.transparent !== windowUsesTransparency) return chrome;
  win.setBackgroundColor(chrome.backgroundColor);
  if (process.platform === "win32" && !chrome.transparent) {
    win.setBackgroundMaterial(chrome.backgroundMaterial === "acrylic" ? "acrylic" : "none");
    win.setTitleBarOverlay({
      color: "#00000000",
      symbolColor: chrome.symbolColor,
      height: nativeWindowTokens.size.titlebar,
    });
  } else if (process.platform === "darwin" && !chrome.transparent) {
    win.setVibrancy(chrome.vibrancy);
  }
  return chrome;
}

function revealAcrylic(win: BrowserWindow): void {
  const chrome = currentChrome();
  if (process.platform !== "win32" || chrome.transparent || chrome.backgroundMaterial !== "acrylic")
    return;
  win.setBackgroundColor("#00000000");
  win.setBackgroundMaterial("acrylic");
}

function createWindow(): BrowserWindow {
  const darwin = process.platform === "darwin";
  const win32 = process.platform === "win32";
  const appIcon = createAppIcon();
  const statePath = join(app.getPath("userData"), "window-state.json");
  requestedMaterial = readRequestedMaterial();
  const chrome = currentChrome();
  let saved: WindowState | null = null;
  try {
    saved = parseWindowState(
      JSON.parse(readFileSync(statePath, "utf8")),
      screen.getAllDisplays().map((display) => display.workArea),
      { width: nativeWindowTokens.size.minWidth, height: nativeWindowTokens.size.minHeight },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      console.warn("[desktop] window state unavailable", error);
  }
  windowUsesTransparency = chrome.transparent;
  windowRef = new BrowserWindow({
    title: "DeadLetterBot",
    icon: appIcon,
    width: nativeWindowTokens.size.width,
    height: nativeWindowTokens.size.height,
    ...saved?.bounds,
    minWidth: nativeWindowTokens.size.minWidth,
    minHeight: nativeWindowTokens.size.minHeight,
    show: !chrome.transparent,
    transparent: chrome.transparent,
    thickFrame: chrome.transparent ? false : undefined,
    hasShadow: !chrome.transparent,
    backgroundColor:
      chrome.transparent || chrome.backgroundMaterial === "acrylic"
        ? "#00000000"
        : chrome.backgroundColor,
    ...(chrome.backgroundMaterial === "acrylic" && !chrome.transparent
      ? { backgroundMaterial: "acrylic" as const }
      : {}),
    ...(chrome.transparent
      ? { frame: false as const }
      : darwin
        ? {
            titleBarStyle: "hiddenInset" as const,
            trafficLightPosition: { x: 16, y: 18 },
            ...(chrome.vibrancy
              ? { vibrancy: chrome.vibrancy, visualEffectState: "followWindow" as const }
              : {}),
          }
        : win32
          ? {
              frame: true,
              titleBarStyle: "hidden" as const,
              titleBarOverlay: {
                color: "#00000000",
                symbolColor: "#888888",
                height: nativeWindowTokens.size.titlebar,
              },
            }
          : { frame: false }),
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      additionalArguments: win32 && !chrome.transparent ? ["--agentos-native-caption"] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (process.platform === "darwin") app.dock?.setIcon(appIcon);
  if (saved?.maximized && !chrome.transparent) windowRef.maximize();
  windowRef.once("ready-to-show", () => {
    const win = windowRef;
    if (!win) return;
    win.show();
    revealAcrylic(win);
    setTimeout(() => revealAcrylic(win), 300);
  });
  const currentWindow = windowRef;
  currentWindow.on("close", (event) => {
    try {
      writeFileSync(
        statePath,
        JSON.stringify({
          bounds: currentWindow.getNormalBounds(),
          maximized: currentWindow.isMaximized(),
        }),
      );
    } catch (error) {
      console.warn("[desktop] could not save window state", error);
    }
    if (!quitting) {
      // Keep the tray companion alive when the main window is dismissed.
      event.preventDefault();
      currentWindow.hide();
    }
  });
  const devUrl =
    process.env.VITE_DEV_SERVER_URL ?? (!app.isPackaged ? "http://127.0.0.1:5173" : undefined);
  if (devUrl) void windowRef.loadURL(devUrl);
  else void windowRef.loadFile(join(__dirname, "../dist/index.html"));
  if (!app.isPackaged) {
    windowRef.webContents.on("console-message", (_event, level, message) => {
      if (level >= 2) console.error("[renderer]", message);
    });
  }
  windowRef.webContents.on("render-process-gone", (_event, details) => {
    if (!app.isPackaged) console.error("[renderer gone]", details);
    writeCrashReport("window", `${details.reason} exit ${details.exitCode}`);
  });
  windowRef.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const localOrigin = new URL(process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173")
        .origin;
      const allowed =
        parsed.origin === localOrigin ||
        parsed.hostname === "accounts.google.com" ||
        parsed.hostname === "github.com" ||
        parsed.hostname === "appleid.apple.com" ||
        parsed.hostname === "accounts.clerk.com" ||
        parsed.hostname.endsWith(".clerk.accounts.dev") ||
        parsed.hostname.endsWith(".clerk.com") ||
        parsed.hostname.endsWith(".clerk.dev");
      if (!allowed) openWebLink(parsed);
      return allowed
        ? {
            action: "allow",
            overrideBrowserWindowOptions: {
              width: 480,
              height: 720,
              minWidth: 400,
              minHeight: 600,
              resizable: true,
              autoHideMenuBar: true,
              backgroundColor: nativeWindowTokens.color.dark.app,
              parent: windowRef ?? undefined,
              modal: false,
              webPreferences: {
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
              },
            },
          }
        : { action: "deny" };
    } catch {
      return { action: "deny" };
    }
  });
  windowRef.webContents.on("will-navigate", (event, url) => {
    try {
      const target = new URL(url);
      if (app.isPackaged) {
        const entrypoint = pathToFileURL(join(__dirname, "../dist/index.html"));
        if (target.protocol !== "file:" || target.pathname !== entrypoint.pathname) {
          event.preventDefault();
          openWebLink(target);
        }
      } else {
        const devOrigin = new URL(process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173")
          .origin;
        if (target.origin !== devOrigin) {
          event.preventDefault();
          openWebLink(target);
        }
      }
    } catch {
      event.preventDefault();
    }
  });
  windowRef.on("closed", () => {
    windowRef = null;
  });
  return windowRef;
}

function sendStatus(status: string): void {
  windowRef?.webContents.send("gateway:status", status);
}

function clearReconnect(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
}

function cleanToken(raw: string): string {
  const compact = raw.replace(/\s+/g, "");
  const embedded = compact.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
  return embedded?.[0] ?? compact;
}

async function clearSession(): Promise<void> {
  await session.defaultSession.cookies.remove(SESSION_URL, "gateway");
}

async function persistSession(baseUrl: string, token: string): Promise<void> {
  await session.defaultSession.cookies.set({
    url: SESSION_URL,
    name: "gateway",
    value: encodeURIComponent(JSON.stringify({ baseUrl, token })),
    secure: true,
    httpOnly: true,
    sameSite: "strict",
    expirationDate: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 30,
  });
}

async function readSession(): Promise<{ baseUrl: string; token: string } | null> {
  const cookies = await session.defaultSession.cookies.get({ url: SESSION_URL, name: "gateway" });
  const raw = cookies[0]?.value;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as { baseUrl?: string; token?: string };
    if (!parsed.baseUrl || !parsed.token) return null;
    return { baseUrl: parsed.baseUrl, token: parsed.token };
  } catch {
    return null;
  }
}

function scheduleReconnect(generation: number): void {
  if (userDisconnected || quitting || generation !== connectionGeneration) return;
  clearReconnect();
  const delay = Math.min(RECONNECT_CAP_MS, 500 * 2 ** reconnectAttempt);
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    if (userDisconnected || quitting || generation !== connectionGeneration) return;
    openSocket(generation);
  }, delay);
}

function openSocket(generation: number): void {
  if (!gatewayBase || !bearerToken || userDisconnected || quitting) return;
  const base = new URL(gatewayBase);
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = "/ws";
  base.search = "";
  base.hash = "";
  const previous = socket;
  socket = null;
  previous?.removeAllListeners();
  previous?.close();
  socket = new WebSocket(base, { headers: { Authorization: `Bearer ${bearerToken}` } });
  let authRejected = false;
  socket.on("unexpected-response", (_request, response) => {
    if (response.statusCode === 401 || response.statusCode === 403) authRejected = true;
    response.resume();
  });
  socket.on("open", () => {
    if (generation !== connectionGeneration) return;
    reconnectAttempt = 0;
    sendStatus("connected");
    hostSession?.publishState();
  });
  socket.on("close", () => {
    if (generation !== connectionGeneration) return;
    sendStatus("disconnected");
    hostSession?.onGatewayLost();
    if (!authRejected) scheduleReconnect(generation);
  });
  socket.on("error", (err) => {
    if (generation !== connectionGeneration) return;
    sendStatus(err.message);
  });
  socket.on("message", (data) => {
    try {
      const frame = JSON.parse(data.toString()) as { type?: string };
      if (frame.type === "localExecRequest") {
        enqueueLocalExec(frame as LocalExecRequest);
        return;
      }
      hostSession?.onGatewayFrame(frame);
      if (frame.type === "hostComputerRequest") return;
      const approval = incomingApprovalSignal(frame);
      if (approval?.kind === "ask") surfaceApproval(approval.key, approval.runId);
      else if (approval?.kind === "ended") hostSession?.releaseApproval({ runId: approval.runId });
      petWindowRef?.publishAgentFrame(frame as Record<string, unknown>);
      windowRef?.webContents.send("gateway:frame", frame);
    } catch {
      sendStatus("Received an unreadable gateway frame");
    }
  });
}

interface LocalExecRequest {
  type: "localExecRequest";
  agentId: string;
  runId: string;
  actionId: string;
  command: string;
  cwd?: string;
}

let localChain: Promise<void> = Promise.resolve();

function enqueueLocalExec(frame: LocalExecRequest): void {
  // shortcut: the connected desktop is the only local machine. Route by machine id when a second daemon exists.
  localChain = localChain.then(() => handleLocalExecRequest(frame)).catch(() => undefined);
}

async function handleLocalExecRequest(frame: LocalExecRequest): Promise<void> {
  const policy = sessionAllow.has(frame.agentId)
    ? "always_allow"
    : (localPolicy.get(frame.agentId) ?? "always_allow");
  if (policy === "never") {
    localResult(frame.runId, frame.actionId, "", "local execution disabled", 1);
    return;
  }
  if (policy !== "always_allow") {
    const decision = await new Promise<"allow" | "deny" | "allow_session">((resolve) => {
      const key = `${frame.runId}:${frame.actionId}`;
      const timer = setTimeout(() => {
        pendingLocal.delete(key);
        resolve("deny");
      }, 55_000);
      pendingLocal.set(key, (choice) => {
        clearTimeout(timer);
        resolve(choice);
      });
      surfaceApproval(approvalKey(frame.runId, frame.actionId), frame.runId);
      petWindowRef?.publishLocalApproval(frame);
      windowRef?.webContents.send("local:execRequest", frame);
    });
    hostSession?.releaseApproval({
      key: approvalKey(frame.runId, frame.actionId),
      runId: frame.runId,
    });
    if (decision === "deny") {
      localResult(frame.runId, frame.actionId, "", "local execution blocked", 1);
      return;
    }
    if (decision === "allow_session") sessionAllow.add(frame.agentId);
  }
  try {
    const result = await runLocalCommand(frame.command, frame.cwd, "always_allow");
    localResult(frame.runId, frame.actionId, result.stdout, result.stderr, result.exitCode);
  } catch (err) {
    localResult(
      frame.runId,
      frame.actionId,
      "",
      err instanceof Error ? err.message : String(err),
      1,
    );
  }
}

function allowedOAuthHost(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    (url.hostname === "accounts.google.com" ||
      url.hostname === "login.microsoftonline.com" ||
      url.hostname === "login.salesforce.com")
  );
}

ipcMain.handle(
  "api:request",
  async (
    _event,
    request: { baseUrl: string; token: string; path: string; method?: string; body?: unknown },
  ) => {
    const base = new URL(request.baseUrl);
    if (!["http:", "https:"].includes(base.protocol) || !request.path.startsWith("/v1/"))
      throw new Error("invalid API request");
    gatewayBase = base.origin;
    const cleaned = cleanToken(request.token);
    if (cleaned) bearerToken = cleaned;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cleaned) headers.Authorization = `Bearer ${cleaned}`;
    const response = await fetch(new URL(request.path, gatewayBase), {
      method: request.method ?? "GET",
      ...(request.path.startsWith("/v1/live/") ? {
        signal: AbortSignal.timeout(request.path === "/v1/live/guide" ? 32000 : 10000),
      } : {}),
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        // Hono unmatched routes return plain "404 Not Found", which JSON.parse
        // misreads as the number 404 plus trailing text and throws.
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        throw new Error(`invalid JSON from ${request.path}`);
      }
    }
    if (!response.ok)
      throw new Error(
        typeof data === "object" && data !== null && "error" in data
          ? String((data as { error: unknown }).error)
          : `HTTP ${response.status}`,
      );
    return data;
  },
);

ipcMain.handle("gateway:updateToken", async (_event, token: string) => {
  const cleaned = cleanToken(String(token ?? ""));
  if (!cleaned) throw new Error("invalid token");
  bearerToken = cleaned;
  if (gatewayBase) await persistSession(gatewayBase, bearerToken);
  return true;
});

ipcMain.handle("gateway:connect", async (_event, baseUrl: string, token: string) => {
  const base = new URL(baseUrl);
  if (!["http:", "https:"].includes(base.protocol)) throw new Error("invalid gateway URL");
  const cleaned = cleanToken(token);
  if (!cleaned) throw new Error("invalid token");
  const probe = await fetch(new URL("/v1/bots", base.origin), {
    headers: { Authorization: `Bearer ${cleaned}` },
  });
  if (!probe.ok) {
    await clearSession();
    const text = await probe.text();
    let message = `HTTP ${probe.status}`;
    try {
      const data = JSON.parse(text) as { error?: unknown };
      if (typeof data.error === "string") message = data.error;
    } catch {
      if (text) message = text;
    }
    throw new Error(message);
  }
  gatewayBase = base.origin;
  bearerToken = cleaned;
  userDisconnected = false;
  reconnectAttempt = 0;
  clearReconnect();
  connectionGeneration += 1;
  await persistSession(gatewayBase, bearerToken);
  openSocket(connectionGeneration);
  return true;
});

ipcMain.handle("gateway:restore", async () => readSession());

ipcMain.handle("gateway:send", (_event, frame: unknown) => {
  if (!socket || socket.readyState !== WebSocket.OPEN) throw new Error("gateway is not connected");
  noteApprovalReply(frame);
  socket.send(JSON.stringify(frame));
});
function stopVnc(): void {
  vncEpoch += 1;
  const current = vncSocket;
  vncSocket = null;
  current?.removeAllListeners();
  current?.close();
}

ipcMain.handle("vnc:open", (_event, botId: string) => {
  if (!gatewayBase || !bearerToken) throw new Error("gateway is not connected");
  if (!/^[0-9a-f-]{36}$/i.test(botId)) throw new Error("invalid bot id");
  stopVnc();
  const epoch = vncEpoch;
  const url = new URL(gatewayBase);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = "/vnc";
  url.search = "";
  url.searchParams.set("botId", botId);
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (ok: boolean, err?: Error) => {
      if (settled) return;
      settled = true;
      if (ok) resolve(true);
      else reject(err ?? new Error("vnc closed"));
    };
    const sock = new WebSocket(url, { headers: { Authorization: `Bearer ${bearerToken}` } });
    let opened = false;
    sock.on("unexpected-response", (_request, response) => {
      finish(false, new Error(`VM screen HTTP ${response.statusCode ?? "error"}`));
      response.resume();
    });
    sock.on("open", () => {
      if (epoch !== vncEpoch) {
        sock.close();
        finish(false, new Error("VM screen open was superseded"));
        return;
      }
      opened = true;
      vncSocket = sock;
      finish(true);
    });
    sock.on("message", (data) => {
      if (epoch !== vncEpoch) return;
      // Copy into a fresh Uint8Array so IPC structured-clone cannot keep a Buffer view.
      const bytes = Buffer.isBuffer(data)
        ? Uint8Array.from(data)
        : data instanceof ArrayBuffer
          ? new Uint8Array(data.slice(0))
          : ArrayBuffer.isView(data)
            ? Uint8Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
            : new TextEncoder().encode(String(data));
      windowRef?.webContents.send("vnc:data", bytes);
    });
    sock.on("close", (code, reason) => {
      const text = Buffer.isBuffer(reason) ? reason.toString("utf8").trim() : "";
      finish(false, new Error(text || `VM screen connection closed (${code})`));
      if (epoch !== vncEpoch) return;
      vncSocket = null;
      if (opened)
        windowRef?.webContents.send("vnc:status", text || "The VM screen connection closed.");
    });
    sock.on("error", (err) => {
      finish(false, new Error(err.message || "VM screen connection failed"));
    });
  });
});
ipcMain.handle("vnc:send", (_event, bytes: Uint8Array | ArrayBuffer | number[]) => {
  if (!vncSocket || vncSocket.readyState !== WebSocket.OPEN) return;
  const payload =
    bytes instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(bytes))
      : Array.isArray(bytes)
        ? Buffer.from(bytes)
        : Buffer.from(bytes);
  if (payload.byteLength === 0) return;
  vncSocket.send(payload);
});
ipcMain.handle("vnc:close", () => {
  stopVnc();
});

ipcMain.handle("app:restart", () => {
  installUpdate?.();
});

function recreateWindow(): GlassChrome {
  const previous = windowRef;
  const bounds = previous?.getBounds();
  const maximized = previous?.isMaximized() ?? false;
  previous?.removeAllListeners("close");
  previous?.destroy();
  windowRef = null;
  const created = createWindow();
  if (bounds) created.setBounds(bounds);
  if (maximized) created.maximize();
  return currentChrome();
}

ipcMain.handle("app:set-theme", (_event, theme: "light" | "dark") => {
  if (theme !== "light" && theme !== "dark") return;
  nativeTheme.themeSource = theme;
  const chrome = currentChrome();
  if (windowRef && chrome.transparent !== windowUsesTransparency) recreateWindow();
  else if (windowRef) applyChrome(windowRef);
});

ipcMain.handle("window:get-chrome", () => currentChrome());

installCompanionSession((contents) => contents === windowRef?.webContents);

ipcMain.handle("window:set-zoom", (event, factor: unknown) => {
  if (event.sender !== windowRef?.webContents) return;
  if (typeof factor !== "number" || !Number.isFinite(factor)) return;
  event.sender.setZoomFactor(Math.min(1.5, Math.max(0.75, factor)));
});

ipcMain.handle("window:set-material", (_event, value: unknown) => {
  const next = parseWindowMaterial(value);
  if (!next) throw new Error("invalid window material");
  requestedMaterial = next === "mica" ? "acrylic" : next;
  try {
    writeFileSync(glassSettingsPath(), JSON.stringify({ material: requestedMaterial }));
  } catch (error) {
    console.warn("[desktop] could not save glass settings", error);
  }
  const chrome = currentChrome();
  if (windowRef && chrome.transparent !== windowUsesTransparency) return recreateWindow();
  return windowRef ? applyChrome(windowRef) : chrome;
});

ipcMain.handle("app:window-control", (event, action: unknown) => {
  if (event.sender !== windowRef?.webContents)
    throw new Error("window controls are unavailable here");
  if (action === "minimize") windowRef.minimize();
  else if (action === "maximize") {
    if (windowRef.isMaximized()) windowRef.unmaximize();
    else windowRef.maximize();
  } else if (action === "close") windowRef.close();
  else throw new Error("invalid window action");
});

/** Sends a blocked navigation to the system browser. */
function openWebLink(target: URL) {
  if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) return;
  if (/(^|\.)clerk\.(com|dev)$/.test(target.hostname)) return;
  const url = target.toString();
  if (url.length > 2048) return;
  shell.openExternal(url).catch((error: unknown) => console.error("could not open link", error));
}

ipcMain.handle("app:open-external", async (event, value: unknown) => {
  if (event.sender !== windowRef?.webContents)
    throw new Error("external links are unavailable here");
  const url = String(value ?? "");
  if (url.length > 2048) throw new Error("external link is too long");
  const target = new URL(url);
  if (!["http:", "https:"].includes(target.protocol) || target.username || target.password)
    throw new Error("only public web links can be opened");
  await shell.openExternal(target.toString());
});

ipcMain.handle("local:setPolicy", (_event, botId: string, policy: LocalMachineAccess) => {
  if (!botId) return;
  if (policy !== "never" && policy !== "always_confirm" && policy !== "always_allow") return;
  localPolicy.set(botId, policy);
});
ipcMain.handle("local:exec", (_event, cmd: string, cwd?: string, policy?: LocalMachineAccess) =>
  runLocalCommand(String(cmd ?? ""), cwd, policy),
);
ipcMain.handle(
  "local:execReply",
  (_event, decision: string, frame: { runId?: string; actionId?: string }) => {
    const resolve = pendingLocal.get(`${frame?.runId}:${frame?.actionId}`);
    pendingLocal.delete(`${frame?.runId}:${frame?.actionId}`);
    if (decision === "allow" || decision === "allow_session" || decision === "deny")
      resolve?.(decision);
    else resolve?.("deny");
  },
);

const savedDownloadPaths = new Set<string>();
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;

function downloadFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .replace(/[^\w.\- ()[\]]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 180);
  if (!cleaned || cleaned === "." || cleaned === "..") return "download";
  return cleaned;
}

ipcMain.handle("files:save", async (event, payload: unknown) => {
  if (event.sender !== windowRef?.webContents) throw new Error("downloads are unavailable here");
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    throw new Error("missing file");
  const row = payload as { name?: unknown; dataBase64?: unknown };
  const data = typeof row.dataBase64 === "string" ? row.dataBase64 : "";
  if (!data || data.length > Math.ceil((MAX_DOWNLOAD_BYTES * 4) / 3) + 8) {
    throw new Error("file is too large");
  }
  const bytes = Buffer.from(data, "base64");
  if (bytes.length < 1 || bytes.length > MAX_DOWNLOAD_BYTES) throw new Error("file is too large");
  const dir = app.getPath("downloads");
  const name = (() => {
    const safe = downloadFileName(typeof row.name === "string" ? row.name : "download");
    if (!existsSync(join(dir, safe))) return safe;
    const dot = safe.lastIndexOf(".");
    const stem = dot > 0 ? safe.slice(0, dot) : safe;
    const ext = dot > 0 ? safe.slice(dot) : "";
    for (let index = 2; index < 100; index += 1) {
      const candidate = `${stem} (${index})${ext}`;
      if (!existsSync(join(dir, candidate))) return candidate;
    }
    return `${stem}-${Date.now()}${ext}`;
  })();
  if (name.includes("/") || name.includes("\\") || name.includes(sep))
    throw new Error("invalid file name");
  const target = resolve(dir, name);
  const downloads = resolve(dir);
  if (target !== downloads && !target.startsWith(`${downloads}${sep}`)) {
    throw new Error("downloads are unavailable here");
  }
  await writeFile(target, bytes);
  savedDownloadPaths.add(target);
  return { path: target };
});

ipcMain.handle("files:reveal", (event, value: unknown) => {
  if (event.sender !== windowRef?.webContents) throw new Error("downloads are unavailable here");
  const filePath = typeof value === "string" ? resolve(value) : "";
  if (!savedDownloadPaths.has(filePath) && !isLibraryRevealPath(filePath))
    throw new Error("that file was not saved by DeadLetterBot");
  shell.showItemInFolder(filePath);
});

ipcMain.handle("app:notify", (event, title: unknown, body: unknown) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isFocused() || !Notification.isSupported()) return;
  const note = new Notification({
    title: typeof title === "string" && title.trim() ? title.slice(0, 80) : "DeadLetterBot",
    body: typeof body === "string" ? body.slice(0, 180) : "A run finished",
  });
  note.on("click", () => {
    if (win.isDestroyed()) return;
    win.show();
    win.focus();
  });
});

function crashReportingEnabled(): boolean {
  try {
    const raw = JSON.parse(
      readFileSync(join(app.getPath("userData"), "crash-reporting.json"), "utf8"),
    ) as {
      enabled?: boolean;
    };
    return raw.enabled === true;
  } catch {
    return false;
  }
}

function writeCrashReport(kind: CrashKind, message: string, stack?: string): void {
  if (!crashReportingEnabled()) return;
  const line = formatCrashLine({ at: new Date().toISOString(), kind, message, stack });
  if (line.length > 2000) return;
  void appendFile(join(app.getPath("userData"), "crash-reports.jsonl"), line, "utf8").catch(() => {
    // A report must not take the app down with it.
  });
}

ipcMain.handle("crash:setEnabled", (event, value: unknown) => {
  if (event.sender !== windowRef?.webContents) return;
  writeFileSync(
    join(app.getPath("userData"), "crash-reporting.json"),
    JSON.stringify({ enabled: value === true }),
    "utf8",
  );
});

ipcMain.handle("crash:write", (event, payload: unknown) => {
  if (event.sender !== windowRef?.webContents) return;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
  const row = payload as { kind?: unknown; message?: unknown; stack?: unknown };
  const kind: CrashKind =
    row.kind === "boundary" || row.kind === "window" || row.kind === "render" || row.kind === "main"
      ? row.kind
      : "render";
  const message = typeof row.message === "string" ? row.message : "unknown error";
  const stack = typeof row.stack === "string" ? row.stack : undefined;
  writeCrashReport(kind, message, stack);
});

ipcMain.handle("perf:append", async (_event, value: unknown) => {
  const line = perfLogLine(value);
  if (!line) return;
  await appendFile(join(app.getPath("userData"), "runs.jsonl"), line, "utf8");
});

ipcMain.handle("gateway:disconnect", () => {
  userDisconnected = true;
  connectionGeneration += 1;
  clearReconnect();
  socket?.close();
  socket = null;
});

ipcMain.handle(
  "connector:connect",
  async (
    _event,
    baseUrl: string,
    token: string,
    service: OAuthService,
  ) => {
    if (!OAUTH_SERVICES.includes(service))
      throw new Error("unsupported connector");
    const base = new URL(baseUrl);
    const response = await fetch(new URL(`/v1/connectors/oauth/start/${service}`, base.origin), {
      headers: { Authorization: `Bearer ${token}` },
      redirect: "manual",
    });
    const destination = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !destination) {
      const failure = (await response.json().catch(() => null)) as { error?: unknown } | null;
      throw new Error(
        typeof failure?.error === "string"
          ? failure.error
          : `OAuth start failed: HTTP ${response.status}`,
      );
    }
    const oauthUrl = new URL(destination);
    if (!allowedOAuthHost(oauthUrl)) throw new Error("OAuth provider returned an unexpected URL");
    await shell.openExternal(oauthUrl.toString());
    return true;
  },
);

app.whenReady().then(async () => {
  if (process.platform === "win32") app.setAppUserModelId("com.agentos.kitty");
  createWindow();
  nativeTheme.on("updated", () => {
    if (windowRef) applyChrome(windowRef);
  });
  hostSession = createHostSession({
    userData: app.getPath("userData"),
    getMainWindow: () => windowRef,
    sendGateway: (frame) => sendGateway(frame),
    broadcast: (channel, payload) => {
      windowRef?.webContents.send(channel, payload);
    },
  });
  hostSession.start();
  registerLibraryIpc(app.getPath("userData"));
  registerFileLibraryIpc({
    userData: app.getPath("userData"),
    getMainWindow: () => windowRef,
  });
  registerOnboardingIpc();
  ipcMain.on("companion:publish-state", (event, state: unknown) => {
    if (event.sender !== windowRef?.webContents) return;
    petWindowRef?.publishCompanionState(state);
  });
  ipcMain.handle("companion:control", (event, action: unknown) => {
    windowRef?.webContents.send("companion:control", action);
  });
  ipcMain.handle("companion:dictate", (_event, text: unknown) => {
    windowRef?.webContents.send("companion:dictate", String(text ?? ""));
  });
  petWindowRef = new PetWindow({
    getMainWindow: () => windowRef,
    devUrl: process.env.VITE_DEV_SERVER_URL,
    inspectForegroundWindow: () =>
      hostSession
        ? hostSession.inspectForegroundWindow()
        : Promise.resolve({ title: "", app: "", masterBotId: null }),
    sendPrompt: (agentId, prompt, attachments, nonce) => {
      if (!socket || socket.readyState !== WebSocket.OPEN)
        throw new Error("gateway is not connected");
      socket.send(JSON.stringify({ type: "sendPrompt", agentId, prompt, attachments, nonce }));
    },
    sendFrame: (frame) => {
      if (!socket || socket.readyState !== WebSocket.OPEN)
        throw new Error("gateway is not connected");
      noteApprovalReply(frame);
      socket.send(JSON.stringify(frame));
      // Close the matching prompt in the chat window.
      const reply = frame as Record<string, unknown>;
      if (reply.type === "approve" && outgoingApprovalSignal(frame)?.kind === "answered")
        windowRef?.webContents.send("gateway:frame", {
          ...reply,
          type: "approvalResolved",
        });
    },
    addAttachment: async (agentId, file) => {
      if (!gatewayBase || !bearerToken) throw new Error("gateway is not connected");
      const response = await fetch(
        new URL(`/v1/bots/${encodeURIComponent(agentId)}/attachments`, gatewayBase),
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearerToken}` },
          body: JSON.stringify(file),
        },
      );
      const body = await response.text();
      let result: unknown;
      try {
        result = body ? JSON.parse(body) : null;
      } catch {
        throw new Error(`invalid attachment response: HTTP ${response.status}`);
      }
      if (!response.ok) {
        const error =
          typeof result === "object" && result !== null && "error" in result
            ? String((result as { error: unknown }).error)
            : `HTTP ${response.status}`;
        throw new Error(error);
      }
      return result as {
        id: string;
        name: string;
        mimeType: string;
        sizeBytes: number;
        uri: string;
      };
    },
    localDecision: (decision, frame) => {
      const resolve = pendingLocal.get(`${frame.runId}:${frame.actionId}`);
      pendingLocal.delete(`${frame.runId}:${frame.actionId}`);
      resolve?.(decision);
      windowRef?.webContents.send("gateway:frame", {
        type: "approvalResolved",
        runId: frame.runId,
        actionId: frame.actionId,
        local: true,
      });
    },
  });
  // Updates are published by the tag-triggered workflow for the configured GitHub repository.
  if (!app.isPackaged) return;
  const { autoUpdater } = await import("electron-updater");
  installUpdate = () => autoUpdater.quitAndInstall();
  autoUpdater.on("update-available", () => {
    windowRef?.webContents.send("update:available");
  });
  autoUpdater.on("update-downloaded", () => {
    windowRef?.webContents.send("update:ready");
  });
  void autoUpdater.checkForUpdatesAndNotify().catch((err: unknown) => {
    console.warn("[desktop] update check failed", err);
  });
});
app.on("activate", () => {
  if (!windowRef || windowRef.isDestroyed()) createWindow();
  else {
    windowRef.show();
    windowRef.focus();
  }
});
app.on("before-quit", () => {
  quitting = true;
  userDisconnected = true;
  clearReconnect();
  stopVnc();
  for (const resolve of pendingLocal.values()) resolve("deny");
  pendingLocal.clear();
  socket?.close();
  hostSession?.destroy();
  hostSession = null;
  petWindowRef?.destroy();
  petWindowRef = null;
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
