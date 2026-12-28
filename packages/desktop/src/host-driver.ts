/**
 * OS input for the master bot. Runs in the Electron main process, never the renderer.
 *
 * On Windows the helper also grabs the screen with GDI. This helper is a
 * long-running process so each click does not pay a process start. It is not started
 * until a host action is actually allowed.
 *
 * Windows uses SendInput / keybd_event in a DPI-aware PowerShell host. That avoids
 * a native Node addon, which would have to be rebuilt for Electron's ABI.
 * macOS uses CoreGraphics from the same helper so moves stay in one process.
 * Linux uses xdotool when it is installed.
 */

import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type HostElement,
  type HostPointWindow,
  type PointerSpace,
  cleanControlLabel,
} from "./host-computer";

/** Full path when it exists, so a stock Windows 11 PATH cannot hide powershell.exe. */
export function windowsPowershellPath(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
): string {
  const root = env.SystemRoot || env.WINDIR || "C:\\Windows";
  const full = join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return exists(full) ? full : "powershell.exe";
}

/** Bypass execution policy. The script is generated into userData, not loaded from the asar. */
export function hostHelperLaunch(
  platform: NodeJS.Platform,
  scriptPath: string,
  env: NodeJS.ProcessEnv = process.env,
): { command: string; args: string[] } {
  if (platform === "win32") {
    return {
      command: windowsPowershellPath(env),
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
    };
  }
  return { command: "python3", args: ["-u", scriptPath] };
}

/** Stands for the frame last taken by `grab`. */
export const HOST_FRAME = "@frame";

export interface HostDriver {
  readonly pointerSpace: PointerSpace;
  move(x: number, y: number): Promise<void>;
  button(button: "left" | "right", count: number): Promise<void>;
  drag(points: Array<{ x: number; y: number }>): Promise<void>;
  scroll(dx: number, dy: number): Promise<void>;
  typeText(text: string): Promise<void>;
  key(tokens: string[]): Promise<void>;
  windows(): Promise<Array<{ id: string; title: string; app: string }>>;
  frontWindow(): Promise<string>;
  focusWindow(id: string): Promise<void>;
  /** Resolves with what the helper did, e.g. restored a tray-hidden window. */
  launchApp(target: string): Promise<string>;
  /** UI Automation controls of the foreground window and the taskbar (Windows). */
  elements(): Promise<HostElement[]>;
  /** Name of the control under a physical point, or an empty string. */
  nameAt(x: number, y: number): Promise<string>;
  /** Topmost root window under a physical point (Windows). */
  windowAt(x: number, y: number): Promise<HostPointWindow | null>;
  /** Text lines and their boxes, in the pixel space of the image file. */
  ocr(
    imagePath: string,
  ): Promise<Array<{ text: string; x: number; y: number; w: number; h: number }>>;
  /** Parallel UIA + Windows OCR perception in one round-trip (Windows). */
  perceive(imagePath: string): Promise<{
    elements: HostElement[];
    lines: Array<{ text: string; x: number; y: number; w: number; h: number }>;
    front: string;
  }>;
  /**
   * Write raw BGRA pixels of a physical screen rectangle to `path` (Windows).
   * Pass HOST_FRAME to perceive or ocr to read that same frame.
   */
  grab(rect: { x: number; y: number; w: number; h: number }, path: string): Promise<void>;
  /** Wait until the screen has reacted since the last grab and holds still (Windows). */
  settle(rect: { x: number; y: number; w: number; h: number }, maxMs: number): Promise<string>;
  /** Open a URL, optionally in a named browser, without starting another shell (Windows). */
  openUrl(url: string, browser: string): Promise<void>;
  /** Native UIA pattern action. `used` is fallback when the control lacks the pattern. */
  uiaAct(input: {
    name: string;
    pattern: "invoke" | "setvalue" | "select";
    value?: string;
    x?: number;
    y?: number;
  }): Promise<{ ok: boolean; used: string }>;
  /** Start the helper and surface compile or launch errors. Safe to call more than once. */
  probe(): Promise<void>;
  onUser(listener: (kind: "mouse" | "key" | "click") => void): () => void;
  stop(): void;
}

type HelperMessage = {
  ok?: boolean;
  ready?: boolean;
  error?: string;
  event?: string;
  kind?: string;
  title?: string;
  detail?: string;
  name?: string;
  used?: string;
  window?: unknown;
  windows?: Array<{ id?: string; title?: string; app?: string }>;
  elements?: unknown;
  lines?: unknown;
};

function toHostElements(raw: unknown): HostElement[] {
  const rows = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: HostElement[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const rawName = typeof r.name === "string" ? r.name : "";
    const name = cleanControlLabel(rawName);
    const nums = [r.x, r.y, r.w, r.h].map((value) => Number(value));
    if (!name || nums.some((value) => !Number.isFinite(value))) continue;
    const [x = 0, y = 0, w = 0, h = 0] = nums;
    const pid = Number(r.pid);
    out.push({
      name,
      role: typeof r.role === "string" ? r.role : "",
      scope: r.scope === "taskbar" ? "taskbar" : "window",
      x,
      y,
      w,
      h,
      enabled: r.enabled !== false,
      ...(Number.isFinite(pid) && pid > 0 ? { pid } : {}),
      ...(typeof r.windowTitle === "string" && r.windowTitle ? { windowTitle: r.windowTitle } : {}),
      ...(typeof r.value === "string" && r.value ? { value: r.value } : {}),
      ...(typeof r.toggleState === "string" && r.toggleState ? { toggleState: r.toggleState } : {}),
      ...(r.isPassword === true ? { isPassword: true } : {}),
    });
  }
  return out;
}

function toHostPointWindow(raw: unknown): HostPointWindow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const pid = Number(r.pid);
  if (!Number.isFinite(pid)) return null;
  return {
    pid,
    title: typeof r.title === "string" ? r.title.trim() : "",
    app: typeof r.app === "string" ? r.app.trim() : "",
    ...(r.self === true ? { self: true } : {}),
    ...(r.disabled === true ? { disabled: true } : {}),
    ...(typeof r.blocker === "string" && r.blocker.trim() ? { blocker: r.blocker.trim() } : {}),
  };
}

export function createHostDriver(helperDir: string, ignorePid: number = process.pid): HostDriver {
  const pointerSpace: PointerSpace = process.platform === "darwin" ? "dip" : "physical";
  let child: ChildProcessWithoutNullStreams | null = null;
  let starting: Promise<void> | null = null;
  let buffer = "";
  let pendingReady: { resolve: () => void; reject: (error: Error) => void } | null = null;
  const waiters: Array<{
    resolve: (message: HelperMessage) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  let userListener: ((kind: "mouse" | "key" | "click") => void) | null = null;
  let stderr = "";

  function failAll(error: Error): void {
    for (const waiter of waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  function onLine(line: string): void {
    let message: HelperMessage;
    try {
      message = JSON.parse(line) as HelperMessage;
    } catch {
      return;
    }
    if (
      message.event === "user" &&
      (message.kind === "mouse" || message.kind === "key" || message.kind === "click")
    ) {
      userListener?.(message.kind);
      return;
    }
    if (pendingReady && message.ready) {
      const pending = pendingReady;
      pendingReady = null;
      if (message.ok === false)
        pending.reject(new Error(message.error ?? "host helper failed to start"));
      else pending.resolve();
      return;
    }
    const waiter = waiters.shift();
    if (!waiter) return;
    clearTimeout(waiter.timer);
    waiter.resolve(message);
  }

  function ensure(): Promise<void> {
    if (child && !child.killed) return Promise.resolve();
    if (starting) return starting;
    starting = new Promise<void>((resolve, reject) => {
      mkdirSync(helperDir, { recursive: true });
      const windows = process.platform === "win32";
      const scriptPath = join(helperDir, windows ? "host-helper.ps1" : "host-helper.py");
      const scriptBody = windows ? WINDOWS_HELPER : POSIX_HELPER;
      // PowerShell 5.1 reads a no-BOM file as the system ANSI code page.
      writeFileSync(scriptPath, windows ? `\uFEFF${scriptBody}` : scriptBody, "utf8");
      const launch = hostHelperLaunch(process.platform, scriptPath);
      stderr = "";
      const proc = spawn(launch.command, launch.args, {
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      child = proc;
      const readyTimer = setTimeout(
        () => {
          if (!pendingReady) return;
          pendingReady = null;
          const detail = stderr.trim();
          reject(new Error(detail || "host helper did not start"));
        },
        windows ? 20_000 : 8_000,
      );
      pendingReady = {
        resolve: () => {
          clearTimeout(readyTimer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(readyTimer);
          reject(error);
        },
      };
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk: string) => {
        buffer += chunk;
        let newline = buffer.indexOf("\n");
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          if (line) onLine(line);
          newline = buffer.indexOf("\n");
        }
      });
      proc.stderr.setEncoding("utf8");
      proc.stderr.on("data", (chunk: string) => {
        stderr = `${stderr}${chunk}`.slice(-2_000);
        const text = chunk.trim();
        if (text) console.warn("[host]", text.slice(0, 400));
      });
      proc.on("error", (error) => {
        child = null;
        const wrapped = new Error(stderr.trim() || error.message);
        failAll(wrapped);
        pendingReady?.reject(wrapped);
        pendingReady = null;
      });
      proc.on("exit", (code) => {
        child = null;
        const detail = stderr.trim();
        const message = detail || `host helper stopped${code ? ` (${code})` : ""}`;
        pendingReady?.reject(new Error(message));
        pendingReady = null;
        failAll(new Error(message));
      });
    }).finally(() => {
      starting = null;
    });
    return starting;
  }

  async function request(body: Record<string, unknown>): Promise<HelperMessage> {
    await ensure();
    if (!child) throw new Error("host helper is not running");
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = waiters.findIndex((waiter) => waiter.timer === timer);
        if (index >= 0) waiters.splice(index, 1);
        reject(new Error("host action timed out"));
      }, 15_000);
      waiters.push({
        resolve: (message) => {
          if (message.ok === false) reject(new Error(message.error ?? "host action failed"));
          else resolve(message);
        },
        reject,
        timer,
      });
      child?.stdin.write(`${JSON.stringify({ ignorePid, ...body })}\n`);
    });
  }

  return {
    pointerSpace,
    move: async (x, y) => {
      await request({ op: "move", x: Math.round(x), y: Math.round(y) });
    },
    button: async (button, count) => {
      await request({ op: "click", button, count });
    },
    drag: async (points) => {
      await request({
        op: "drag",
        points: points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })),
      });
    },
    scroll: async (dx, dy) => {
      await request({ op: "scroll", dx, dy });
    },
    typeText: async (text) => {
      await request({ op: "type", text });
    },
    key: async (tokens) => {
      await request({ op: "key", tokens });
    },
    windows: async () => {
      const message = await request({ op: "windows" });
      const rows = Array.isArray(message.windows)
        ? message.windows
        : message.windows
          ? [message.windows]
          : [];
      return rows.map((row) => ({
        id: String(row.id ?? ""),
        title: String(row.title ?? ""),
        app: String(row.app ?? ""),
      }));
    },
    frontWindow: async () => {
      const message = await request({ op: "front" });
      return String(message.title ?? "");
    },
    focusWindow: async (id) => {
      await request({ op: "focus", id });
    },
    launchApp: async (target) => {
      const message = await request({ op: "launch", target });
      return typeof message.detail === "string" ? message.detail : "";
    },
    elements: async () => {
      const message = await request({ op: "elements" });
      return toHostElements(message.elements);
    },
    nameAt: async (x, y) => {
      const message = await request({ op: "nameat", x: Math.round(x), y: Math.round(y) });
      return typeof message.name === "string" ? message.name : "";
    },
    windowAt: async (x, y) => {
      if (process.platform !== "win32") return null;
      const message = await request({ op: "windowat", x: Math.round(x), y: Math.round(y) });
      return toHostPointWindow(message.window);
    },
    ocr: async (imagePath) => {
      const message = await request({ op: "ocr", path: imagePath.replaceAll("/", "\\") });
      const rows = Array.isArray(message.lines)
        ? message.lines
        : message.lines
          ? [message.lines]
          : [];
      const out: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const text = typeof r.text === "string" ? r.text.trim() : "";
        const nums = [r.x, r.y, r.w, r.h].map((value) => Number(value));
        if (!text || nums.some((value) => !Number.isFinite(value))) continue;
        out.push({ text, x: nums[0] ?? 0, y: nums[1] ?? 0, w: nums[2] ?? 0, h: nums[3] ?? 0 });
      }
      return out;
    },
    perceive: async (imagePath) => {
      if (process.platform !== "win32") return { elements: [], lines: [], front: "" };
      const message = await request({ op: "perceive", path: imagePath.replaceAll("/", "\\") });
      const rows = Array.isArray(message.lines)
        ? message.lines
        : message.lines
          ? [message.lines]
          : [];
      const lines: Array<{ text: string; x: number; y: number; w: number; h: number }> = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const r = row as Record<string, unknown>;
        const text = typeof r.text === "string" ? r.text.trim() : "";
        const nums = [r.x, r.y, r.w, r.h].map((value) => Number(value));
        if (!text || nums.some((value) => !Number.isFinite(value))) continue;
        lines.push({ text, x: nums[0] ?? 0, y: nums[1] ?? 0, w: nums[2] ?? 0, h: nums[3] ?? 0 });
      }
      return {
        elements: toHostElements(message.elements),
        lines,
        front: typeof message.title === "string" ? message.title : "",
      };
    },
    grab: async (rect, path) => {
      if (process.platform !== "win32") throw new Error("screen grab needs Windows");
      await request({
        op: "grab",
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
        path: path.replaceAll("/", "\\"),
      });
    },
    settle: async (rect, maxMs) => {
      if (process.platform !== "win32") return "skipped";
      const message = await request({
        op: "settle",
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h),
        ms: Math.round(maxMs),
      });
      return typeof message.detail === "string" ? message.detail : "";
    },
    openUrl: async (url, browser) => {
      if (process.platform !== "win32") throw new Error("opening URLs needs Windows");
      await request({ op: "openurl", url, browser });
    },
    uiaAct: async (input) => {
      if (process.platform !== "win32") return { ok: false, used: "fallback" };
      try {
        const message = await request({
          op: "uiact",
          name: input.name,
          pattern: input.pattern,
          ...(input.value !== undefined ? { value: input.value } : {}),
          ...(input.x !== undefined ? { x: Math.round(input.x) } : {}),
          ...(input.y !== undefined ? { y: Math.round(input.y) } : {}),
        });
        const used = typeof message.detail === "string" ? message.detail : "fallback";
        return { ok: message.ok !== false && used !== "fallback" && used !== "none", used };
      } catch {
        return { ok: false, used: "fallback" };
      }
    },
    probe: () => ensure(),
    onUser: (listener) => {
      userListener = listener;
      return () => {
        if (userListener === listener) userListener = null;
      };
    },
    stop: () => {
      const proc = child;
      child = null;
      if (!proc) return;
      try {
        proc.stdin.write(`${JSON.stringify({ op: "release" })}\n`);
      } catch {
        // The helper is already going away.
      }
      setTimeout(() => {
        if (!proc.killed) proc.kill();
      }, 150).unref?.();
    },
  };
}

const WINDOWS_HELPER = String.raw`
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
try {
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class HostInput {
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int awareness);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint dx, uint dy, uint data, UIntPtr extra);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int cb);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder text, int count);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public class PointWindowInfo {
    public int pid { get; set; }
    public string title { get; set; }
    public string app { get; set; }
    public bool self { get; set; }
    public bool disabled { get; set; }
    public string blocker { get; set; }
  }
  const uint LEFTDOWN = 0x0002, LEFTUP = 0x0004, RIGHTDOWN = 0x0008, RIGHTUP = 0x0010, WHEEL = 0x0800;
  const uint KEYUP = 0x0002, UNICODE = 0x0004;
  static int botUntil;
  static volatile bool running = true;
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct HARDWAREINPUT {
    public uint uMsg; public ushort wParamL; public ushort wParamH;
  }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion u; }
  public static void Arm() {
    try { SetProcessDpiAwareness(2); } catch { SetProcessDPIAware(); }
    new Thread(Poll) { IsBackground = true }.Start();
  }
  static void Poll() {
    int[] keys = new int[] { 8,9,13,27,32,46,48,49,50,51,52,53,54,55,56,57,65,66,67,68,69,70,71,72,73,74,75,76,77,78,79,80,81,82,83,84,85,86,87,88,89,90 };
    while (running) {
      Thread.Sleep(40);
      if (Environment.TickCount < botUntil) continue;
      int[] buttons = new int[] { 1, 2 };
      bool clicked = false;
      foreach (int vk in buttons) {
        if ((GetAsyncKeyState(vk) & 0x8000) != 0) { Write("{\"event\":\"user\",\"kind\":\"click\"}"); botUntil = Environment.TickCount + 400; clicked = true; break; }
      }
      if (clicked) continue;
      foreach (int vk in keys) {
        if ((GetAsyncKeyState(vk) & 0x8000) != 0) { Write("{\"event\":\"user\",\"kind\":\"key\"}"); botUntil = Environment.TickCount + 400; break; }
      }
    }
  }
  public static void Grace(int ms) { botUntil = Environment.TickCount + ms; }
  public static void Move(int x, int y) { Grace(120); SetCursorPos(x, y); }
  public static void Click(string button, int count) {
    Grace(200);
    uint down = button == "right" ? RIGHTDOWN : LEFTDOWN;
    uint up = button == "right" ? RIGHTUP : LEFTUP;
    for (int i = 0; i < count; i++) { mouse_event(down, 0, 0, 0, UIntPtr.Zero); mouse_event(up, 0, 0, 0, UIntPtr.Zero); }
  }
  public static void Wheel(int dy) { Grace(120); mouse_event(WHEEL, 0, 0, unchecked((uint)dy), UIntPtr.Zero); }
  public static void DragPath(string path) {
    var parts = path.Split(new[] { ';' }, StringSplitOptions.RemoveEmptyEntries);
    if (parts.Length == 0) return;
    Grace(parts.Length * 16 + 200);
    var first = parts[0].Split(',');
    Move(int.Parse(first[0]), int.Parse(first[1]));
    mouse_event(LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
    foreach (var part in parts) {
      var xy = part.Split(',');
      SetCursorPos(int.Parse(xy[0]), int.Parse(xy[1]));
      Thread.Sleep(8);
    }
    mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
  }
  public static string WindowTitleOf(IntPtr h) {
    if (h == IntPtr.Zero) return "";
    var text = new StringBuilder(512);
    GetWindowText(h, text, text.Capacity);
    return text.ToString();
  }
  public static IntPtr TopAppWindow(int ignorePid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h) || IsIconic(h)) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (ignorePid > 0 && pid == (uint)ignorePid) return true;
      string title = WindowTitleOf(h).Trim();
      if (title.Length == 0 || title == "Default IME" || title == "MSCTFIME UI" || title == "Program Manager") return true;
      var cls = new StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      string kind = cls.ToString();
      if (kind == "Shell_TrayWnd" || kind == "Progman" || kind == "WorkerW" || kind == "Windows.UI.Core.CoreWindow" || kind.StartsWith("IME") || kind == "tooltips_class32" || kind.StartsWith("GDI+")) return true;
      RECT r;
      GetWindowRect(h, out r);
      if ((r.Right - r.Left) < 80 || (r.Bottom - r.Top) < 40) return true;
      found = h;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  public static string FrontTitle(int ignorePid) {
    var handle = GetForegroundWindow();
    if (handle != IntPtr.Zero) {
      uint pid;
      GetWindowThreadProcessId(handle, out pid);
      if (ignorePid <= 0 || pid != (uint)ignorePid) {
        string fgTitle = WindowTitleOf(handle).Trim();
        if (fgTitle.Length > 0) return fgTitle;
      }
    }
    var top = TopAppWindow(ignorePid);
    return top != IntPtr.Zero ? WindowTitleOf(top).Trim() : "";
  }
  public static IntPtr ActiveAppWindow(int ignorePid, out int outPid, out string outTitle) {
    outPid = 0;
    outTitle = "";
    IntPtr front = GetForegroundWindow();
    uint fPid = 0;
    if (front != IntPtr.Zero) GetWindowThreadProcessId(front, out fPid);
    if (front == IntPtr.Zero || (ignorePid > 0 && fPid == (uint)ignorePid)) {
      front = TopAppWindow(ignorePid);
      fPid = 0;
      if (front != IntPtr.Zero) GetWindowThreadProcessId(front, out fPid);
    }
    if (front != IntPtr.Zero) {
      outPid = (int)fPid;
      outTitle = WindowTitleOf(front).Trim();
    }
    return front;
  }
  public static PointWindowInfo InspectPoint(int x, int y, int ignorePid) {
    IntPtr raw = WindowFromPoint(new POINT { X = x, Y = y });
    if (raw == IntPtr.Zero) return null;
    IntPtr root = GetAncestor(raw, 2);
    if (root == IntPtr.Zero) root = raw;
    uint pid;
    GetWindowThreadProcessId(root, out pid);
    string title = WindowTitleOf(root).Trim();
    string app = "";
    try { app = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { }
    bool isSelf = ignorePid > 0 && pid == (uint)ignorePid;
    bool isDisabled = !isSelf && !IsWindowEnabled(root);
    string blocker = "";
    if (isDisabled) {
      EnumWindows(delegate (IntPtr h, IntPtr l) {
        if (!IsWindowVisible(h) || !IsWindowEnabled(h)) return true;
        uint p;
        GetWindowThreadProcessId(h, out p);
        if (p != pid || h == root) return true;
        string t = WindowTitleOf(h).Trim();
        if (t.Length == 0 || t == "Default IME" || t == "MSCTFIME UI") return true;
        blocker = t;
        return false;
      }, IntPtr.Zero);
      if (blocker.Length == 0) blocker = FrontTitle(ignorePid);
    }
    return new PointWindowInfo { pid = (int)pid, title = title, app = app, self = isSelf, disabled = isDisabled, blocker = blocker };
  }
  public static void Type(string text) {
    Grace(text.Length * 20 + 250);
    var list = new List<INPUT>();
    foreach (char ch in text) { list.Add(KeyChar(ch, false)); list.Add(KeyChar(ch, true)); }
    if (list.Count > 0) {
      uint sent = SendInput((uint)list.Count, list.ToArray(), Marshal.SizeOf(typeof(INPUT)));
      if (sent != (uint)list.Count) throw new Exception("SendInput typed " + sent + " of " + list.Count);
    }
  }
  static INPUT KeyChar(char ch, bool up) {
    INPUT input = new INPUT();
    input.type = 1;
    input.u.ki.wScan = ch;
    input.u.ki.dwFlags = UNICODE | (up ? KEYUP : 0);
    return input;
  }
  public static void Key(string[] tokens) {
    Grace(250);
    byte[] mods = Mods(tokens);
    byte key = KeyByte(tokens[tokens.Length - 1]);
    foreach (byte mod in mods) keybd_event(mod, 0, 0, UIntPtr.Zero);
    if (key != 0) { keybd_event(key, 0, 0, UIntPtr.Zero); keybd_event(key, 0, KEYUP, UIntPtr.Zero); }
    for (int i = mods.Length - 1; i >= 0; i--) keybd_event(mods[i], 0, KEYUP, UIntPtr.Zero);
  }
  static byte[] Mods(string[] tokens) {
    var list = new List<byte>();
    for (int i = 0; i < tokens.Length - 1; i++) {
      if (tokens[i] == "ctrl") list.Add(0x11);
      else if (tokens[i] == "shift") list.Add(0x10);
      else if (tokens[i] == "alt") list.Add(0x12);
      else if (tokens[i] == "meta") list.Add(0x5B);
    }
    return list.ToArray();
  }
  static byte KeyByte(string token) {
    switch (token) {
      case "enter": case "return": return 0x0D;
      case "tab": return 0x09;
      case "escape": case "esc": return 0x1B;
      case "backspace": return 0x08;
      case "delete": return 0x2E;
      case "space": return 0x20;
      case "left": return 0x25;
      case "up": return 0x26;
      case "right": return 0x27;
      case "down": return 0x28;
      case "home": return 0x24;
      case "end": return 0x23;
      case "pageup": return 0x21;
      case "pagedown": return 0x22;
    }
    if (token.Length == 1) {
      char c = char.ToUpperInvariant(token[0]);
      if (c >= 'A' && c <= 'Z') return (byte)c;
      if (c >= '0' && c <= '9') return (byte)c;
    }
    if (token.Length >= 2 && token[0] == 'f') {
      int n;
      if (int.TryParse(token.Substring(1), out n) && n >= 1 && n <= 12) return (byte)(0x6F + n);
    }
    return 0;
  }
  public static void Release() {
    running = false;
    keybd_event(0x11, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x10, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x12, 0, KEYUP, UIntPtr.Zero);
    keybd_event(0x5B, 0, KEYUP, UIntPtr.Zero);
    mouse_event(LEFTUP, 0, 0, 0, UIntPtr.Zero);
    mouse_event(RIGHTUP, 0, 0, 0, UIntPtr.Zero);
  }
  public static bool FocusHandle(IntPtr h) {
    if (h == IntPtr.Zero) throw new Exception("window has no handle");
    Grace(300);
    if (IsIconic(h)) ShowWindow(h, 9);
    else if (!IsWindowVisible(h)) ShowWindow(h, 5);
    if (GetForegroundWindow() == h) return true;
    IntPtr fg = GetForegroundWindow();
    uint curThread = GetCurrentThreadId();
    uint fgPid = 0;
    uint targetPid = 0;
    uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out fgPid) : 0;
    uint targetThread = GetWindowThreadProcessId(h, out targetPid);
    bool attachedFg = false;
    bool attachedTarget = false;
    try {
      if (fgThread != 0 && fgThread != curThread) attachedFg = AttachThreadInput(curThread, fgThread, true);
      if (targetThread != 0 && targetThread != curThread && targetThread != fgThread) attachedTarget = AttachThreadInput(curThread, targetThread, true);
      SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
      SetWindowPos(h, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040);
      BringWindowToTop(h);
      SetForegroundWindow(h);
      if (GetForegroundWindow() != h) {
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        SetForegroundWindow(h);
        keybd_event(0x12, 0, KEYUP, UIntPtr.Zero);
      }
    } finally {
      if (attachedTarget) AttachThreadInput(curThread, targetThread, false);
      if (attachedFg) AttachThreadInput(curThread, fgThread, false);
    }
    return GetForegroundWindow() == h;
  }
  public static void Focus(int pid) {
    var proc = System.Diagnostics.Process.GetProcessById(pid);
    if (proc.MainWindowHandle != IntPtr.Zero) {
      FocusHandle(proc.MainWindowHandle);
      return;
    }
    string restored = RestoreProcessWindow(new int[] { pid });
    if (restored.Length == 0) throw new Exception("window has no handle");
  }
  // Apps minimized to the tray (OBS, Discord, Steam) keep a hidden main window and
  // have no MainWindowHandle, so launching them again only shows "already running".
  public static string RestoreProcessWindow(int[] pids) {
    var wanted = new HashSet<uint>();
    foreach (int p in pids) wanted.Add((uint)p);
    IntPtr best = IntPtr.Zero;
    long bestScore = -1;
    string bestTitle = "";
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      if (!wanted.Contains(pid)) return true;
      var title = new StringBuilder(512);
      GetWindowText(h, title, title.Capacity);
      string text = title.ToString();
      if (text.Length == 0 || text == "Default IME" || text == "MSCTFIME UI") return true;
      var cls = new StringBuilder(256);
      GetClassName(h, cls, cls.Capacity);
      string kind = cls.ToString();
      if (kind.StartsWith("IME") || kind == "tooltips_class32" || kind.StartsWith("GDI+")) return true;
      RECT r;
      GetWindowRect(h, out r);
      long score = Math.Max(0L, (long)(r.Right - r.Left)) * Math.Max(0L, (long)(r.Bottom - r.Top));
      if (IsWindowVisible(h)) score += 1;
      if (score > bestScore) { bestScore = score; best = h; bestTitle = text; }
      return true;
    }, IntPtr.Zero);
    if (best == IntPtr.Zero) return "";
    ShowWindow(best, 5);
    FocusHandle(best);
    return bestTitle;
  }
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr obj);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
  [DllImport("gdi32.dll")] static extern IntPtr CreateDIBSection(IntPtr dc, ref BITMAPINFOHEADER info, uint usage, out IntPtr bits, IntPtr section, uint offset);
  [DllImport("gdi32.dll")] static extern bool GdiFlush();
  [StructLayout(LayoutKind.Sequential)] struct BITMAPINFOHEADER {
    public int size; public int width; public int height; public short planes; public short bitCount;
    public int compression; public int sizeImage; public int xPels; public int yPels; public int clrUsed; public int clrImportant;
  }
  static byte[] frameBytes;
  public static int FrameWidth;
  public static int FrameHeight;
  public static byte[] Frame { get { return frameBytes; } }
  /** Save top-down BGRA pixels of the given physical rectangle. */
  public static void Grab(int x, int y, int w, int h, string path) {
    FrameWidth = 0;
    if (w <= 0 || h <= 0 || w > 16384 || h > 16384) throw new Exception("bad capture size");
    IntPtr screen = GetDC(IntPtr.Zero);
    if (screen == IntPtr.Zero) throw new Exception("screen is unavailable");
    IntPtr mem = IntPtr.Zero, dib = IntPtr.Zero, old = IntPtr.Zero;
    try {
      mem = CreateCompatibleDC(screen);
      var info = new BITMAPINFOHEADER();
      info.size = 40; info.width = w; info.height = -h; info.planes = 1; info.bitCount = 32;
      IntPtr bits;
      dib = CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
      if (dib == IntPtr.Zero) throw new Exception("could not allocate capture");
      old = SelectObject(mem, dib);
      if (!BitBlt(mem, 0, 0, w, h, screen, x, y, 0x00CC0020)) throw new Exception("screen capture failed");
      GdiFlush();
      int length = w * h * 4;
      if (frameBytes == null || frameBytes.Length != length) frameBytes = new byte[length];
      Marshal.Copy(bits, frameBytes, 0, length);
      bool blank = true;
      for (int i = 0; i < length; i += 4) {
        frameBytes[i + 3] = 255;
        if (blank && (frameBytes[i] | frameBytes[i + 1] | frameBytes[i + 2]) != 0) blank = false;
      }
      if (blank) throw new Exception("screen capture was blank");
      System.IO.File.WriteAllBytes(path, frameBytes);
      FrameWidth = w;
      FrameHeight = h;
      beforeTiles = TilesOf(frameBytes, w, h);
    } finally {
      if (old != IntPtr.Zero) SelectObject(mem, old);
      if (dib != IntPtr.Zero) DeleteObject(dib);
      if (mem != IntPtr.Zero) DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
    }
  }
  static int[] TilesOf(byte[] px, int w, int h) {
    var tiles = new int[32 * 18];
    for (int r = 0; r < 18; r++) {
      for (int c = 0; c < 32; c++) {
        int sum = 0;
        for (int j = 0; j < 4; j++) {
          int py = (r * h / 18) + (j * h / 72);
          for (int i = 0; i < 4; i++) {
            int at = (py * w + (c * w / 32) + (i * w / 128)) * 4;
            sum += px[at + 2] * 3 + px[at + 1] * 6 + px[at];
          }
        }
        tiles[r * 32 + c] = sum / 160;
      }
    }
    return tiles;
  }
  static int[] Tiles(int x, int y, int w, int h) {
    IntPtr screen = GetDC(IntPtr.Zero);
    if (screen == IntPtr.Zero) throw new Exception("screen is unavailable");
    IntPtr mem = IntPtr.Zero, dib = IntPtr.Zero, old = IntPtr.Zero;
    try {
      mem = CreateCompatibleDC(screen);
      var info = new BITMAPINFOHEADER();
      info.size = 40; info.width = w; info.height = -h; info.planes = 1; info.bitCount = 32;
      IntPtr bits;
      dib = CreateDIBSection(screen, ref info, 0, out bits, IntPtr.Zero, 0);
      if (dib == IntPtr.Zero) throw new Exception("could not allocate capture");
      old = SelectObject(mem, dib);
      if (!BitBlt(mem, 0, 0, w, h, screen, x, y, 0x00CC0020)) throw new Exception("screen capture failed");
      GdiFlush();
      var tiles = new int[32 * 18];
      for (int r = 0; r < 18; r++) {
        for (int c = 0; c < 32; c++) {
          int sum = 0;
          for (int j = 0; j < 4; j++) {
            int py = (r * h / 18) + (j * h / 72);
            for (int i = 0; i < 4; i++) {
              int px = (c * w / 32) + (i * w / 128);
              int v = Marshal.ReadInt32(bits, (py * w + px) * 4);
              sum += ((v >> 16) & 255) * 3 + ((v >> 8) & 255) * 6 + (v & 255);
            }
          }
          tiles[r * 32 + c] = sum / 160;
        }
      }
      return tiles;
    } finally {
      if (old != IntPtr.Zero) SelectObject(mem, old);
      if (dib != IntPtr.Zero) DeleteObject(dib);
      if (mem != IntPtr.Zero) DeleteDC(mem);
      ReleaseDC(IntPtr.Zero, screen);
    }
  }
  static int Moved(int[] a, int[] b) {
    int n = 0;
    for (int i = 0; i < a.Length; i++) if (Math.Abs(a[i] - b[i]) > 3) n++;
    return n;
  }
  static int[] beforeTiles;
  /** Wait for the screen to react and then hold still. */
  public static string Settle(int x, int y, int w, int h, int maxMs) {
    var clock = System.Diagnostics.Stopwatch.StartNew();
    int[] start = beforeTiles != null && FrameWidth == w && FrameHeight == h ? beforeTiles : null;
    beforeTiles = null;
    int[] last = Tiles(x, y, w, h);
    bool changed = start == null || Moved(start, last) > 3;
    long still = clock.ElapsedMilliseconds;
    while (clock.ElapsedMilliseconds < maxMs) {
      Thread.Sleep(40);
      int[] now = Tiles(x, y, w, h);
      long t = clock.ElapsedMilliseconds;
      if (start != null && !changed && Moved(start, now) > 3) { changed = true; still = t; }
      if (Moved(last, now) > 2) still = t;
      last = now;
      if (changed && t - still >= 120) return "settled";
      if (!changed && t >= Math.Min(maxMs, 260)) return "unchanged";
    }
    return changed ? "moving" : "unchanged";
  }
  public static void Write(string line) { lock (typeof(HostInput)) { Console.Out.WriteLine(line); Console.Out.Flush(); } }
}
"@
} catch {
  $msg = $_.Exception.ToString()
  if ($msg.Length -gt 500) { $msg = $msg.Substring(0, 500) }
  [Console]::Out.WriteLine((@{ ok = $false; ready = $true; error = $msg } | ConvertTo-Json -Compress))
  exit 1
}
[HostInput]::Arm()
# Windows OCR is optional. Boxes come back in the image's own pixels.
$ocrError = ""
$ocrEngine = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType = WindowsRuntime]
  $script:ocrAsTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name.StartsWith("IAsyncOperation")
  })[0]
  $ocrEngine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if (-not $ocrEngine) { $ocrError = "no OCR language is installed" }
} catch {
  $ocrError = $_.Exception.Message
}
function Await-Ocr($task, [Type]$type) {
  try {
    $net = $script:ocrAsTask.MakeGenericMethod($type).Invoke($null, @($task))
    $net.Wait(-1) | Out-Null
    return $net.Result
  } catch {
    $e = $_.Exception
    while ($e.InnerException) { $e = $e.InnerException }
    throw $e.Message
  }
}
function Read-OcrLines([string]$path) {
  if ($path -eq "@frame") {
    if ([HostInput]::FrameWidth -le 0) { throw "no captured frame" }
    $buffer = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer([HostInput]::Frame)
    $bitmap = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer($buffer, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [HostInput]::FrameWidth, [HostInput]::FrameHeight, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore)
    $result = Await-Ocr ($ocrEngine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $bitmap.Dispose()
  } else {
  $file = Await-Ocr ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
  $stream = Await-Ocr ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-Ocr ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-Ocr ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $result = Await-Ocr ($ocrEngine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $stream.Dispose()
  $bitmap.Dispose()
  }
  $lines = New-Object System.Collections.ArrayList
  foreach ($line in $result.Lines) {
    $text = ([string]$line.Text).Trim()
    if (-not $text) { continue }
    $minX = 100000; $minY = 100000; $maxX = 0; $maxY = 0
    foreach ($word in $line.Words) {
      $r = $word.BoundingRect
      if ($r.X -lt $minX) { $minX = $r.X }
      if ($r.Y -lt $minY) { $minY = $r.Y }
      if (($r.X + $r.Width) -gt $maxX) { $maxX = $r.X + $r.Width }
      if (($r.Y + $r.Height) -gt $maxY) { $maxY = $r.Y + $r.Height }
    }
    if ($maxX -le $minX -or $maxY -le $minY) { continue }
    [void]$lines.Add(@{ text = $text.Substring(0, [Math]::Min(240, $text.Length)); x = [int]$minX; y = [int]$minY; w = [int]($maxX - $minX); h = [int]($maxY - $minY) })
  }
  return $lines.ToArray()
}
# UI Automation is optional: if it does not compile, clicks by coordinate still work.
$uiaError = ""
try {
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Automation;
public class HostElement {
  public string name { get; set; }
  public string role { get; set; }
  public string scope { get; set; }
  public int x { get; set; }
  public int y { get; set; }
  public int w { get; set; }
  public int h { get; set; }
  public bool enabled { get; set; }
  public int pid { get; set; }
  public string windowTitle { get; set; }
  public string value { get; set; }
  public string toggleState { get; set; }
  public bool isPassword { get; set; }
}
public static class HostUia {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  static Condition interactive;
  static Condition Interactive() {
    if (interactive != null) return interactive;
    var kinds = new ControlType[] {
      ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.MenuItem,
      ControlType.TabItem, ControlType.Edit, ControlType.Document, ControlType.CheckBox,
      ControlType.RadioButton, ControlType.ComboBox, ControlType.ListItem, ControlType.TreeItem, ControlType.DataItem
    };
    var any = new List<Condition>();
    foreach (var kind in kinds) any.Add(new PropertyCondition(AutomationElement.ControlTypeProperty, kind));
    interactive = new AndCondition(
      new OrCondition(any.ToArray()),
      new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    return interactive;
  }
  static string Clean(string raw) {
    if (string.IsNullOrEmpty(raw)) return "";
    var sb = new StringBuilder(raw.Length);
    for (int i = 0; i < raw.Length; i++) {
      char c = raw[i];
      if ((c >= '\uE000' && c <= '\uF8FF') || c == '\u200B' || c == '\u200C' || c == '\u200D' || c == '\uFEFF') {
        sb.Append(' ');
        continue;
      }
      if (c == '&' && i + 1 < raw.Length) {
        char next = raw[i + 1];
        if (next == '&') { sb.Append('&'); i++; continue; }
        if (char.IsLetterOrDigit(next)) continue;
      }
      sb.Append(c);
    }
    return System.Text.RegularExpressions.Regex.Replace(sb.ToString(), "\\s+", " ").Trim();
  }
  static void Collect(AutomationElement root, string scope, int ownerPid, string ownerTitle, List<HostElement> into, int cap) {
    if (root == null) return;
    var cache = new CacheRequest();
    cache.Add(AutomationElement.NameProperty);
    cache.Add(AutomationElement.HelpTextProperty);
    cache.Add(AutomationElement.AutomationIdProperty);
    cache.Add(AutomationElement.ControlTypeProperty);
    cache.Add(AutomationElement.BoundingRectangleProperty);
    cache.Add(AutomationElement.IsEnabledProperty);
    cache.Add(AutomationElement.IsPasswordProperty);
    cache.Add(ValuePattern.ValueProperty);
    cache.Add(TogglePattern.ToggleStateProperty);
    cache.AutomationElementMode = AutomationElementMode.Full;
    AutomationElementCollection found;
    using (cache.Activate()) { found = root.FindAll(TreeScope.Descendants, Interactive()); }
    foreach (AutomationElement e in found) {
      if (into.Count >= cap) break;
      string role = e.Cached.ControlType.ProgrammaticName.Replace("ControlType.", "");
      string name = Clean(e.Cached.Name);
      if (name.Length == 0 && (role == "Edit" || role == "Document" || role == "ComboBox")) {
        string help = Clean(e.Cached.HelpText);
        string aid = Clean(e.Cached.AutomationId);
        if (help.Length > 0) name = help;
        else if (aid.Length > 0 && aid.Length <= 48) name = aid;
        else if (role == "Edit") name = "Text input";
      }
      if (name.Length == 0) continue;
      var r = e.Cached.BoundingRectangle;
      if (r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
      if (name.Length > 120) name = name.Substring(0, 120);
      string val = "";
      string tog = "";
      if (!e.Cached.IsPassword && (role == "Edit" || role == "ComboBox")) {
        try {
          object vp = e.GetCachedPropertyValue(ValuePattern.ValueProperty, true);
          if (vp != null && vp != AutomationElement.NotSupported) {
            val = Clean(vp.ToString());
            if (val.Length > 80) val = val.Substring(0, 80);
          }
        } catch { }
      }
      if (role == "Button" || role == "CheckBox" || role == "RadioButton" || role == "SplitButton") {
        try {
          object tp = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true);
          if (tp != null && tp != AutomationElement.NotSupported) tog = tp.ToString();
        } catch { }
      }
      into.Add(new HostElement {
        name = name,
        role = role,
        scope = scope,
        x = (int)r.X, y = (int)r.Y, w = (int)r.Width, h = (int)r.Height,
        enabled = e.Cached.IsEnabled,
        pid = ownerPid,
        windowTitle = ownerTitle,
        value = val,
        toggleState = tog,
        isPassword = e.Cached.IsPassword
      });
    }
  }
  public static string NameAt(int x, int y) {
    try {
      var e = AutomationElement.FromPoint(new System.Windows.Point(x, y));
      for (int i = 0; e != null && i < 3; i++) {
        string n = Clean(e.Current.Name);
        if (n.Length > 0) return n.Length > 120 ? n.Substring(0, 120) : n;
        e = TreeWalker.ControlViewWalker.GetParent(e);
      }
    } catch { }
    return "";
  }
  public static HostElement[] List(IntPtr front, int frontPid, string winTitle) {
    var into = new List<HostElement>();
    if (front != IntPtr.Zero) {
      try { Collect(AutomationElement.FromHandle(front), "window", frontPid, winTitle ?? "", into, 500); } catch { }
    }
    try {
      var tray = AutomationElement.RootElement.FindFirst(TreeScope.Children,
        new PropertyCondition(AutomationElement.ClassNameProperty, "Shell_TrayWnd"));
      Collect(tray, "taskbar", 0, "", into, into.Count + 60);
    } catch { }
    return into.ToArray();
  }
  public static Task<HostElement[]> ListAsync(IntPtr front, int frontPid, string winTitle) {
    return Task.Run(delegate () { return List(front, frontPid, winTitle); });
  }
  static AutomationElement FindNamed(string name, int x, int y) {
    string wanted = Clean(name);
    AutomationElement hit = null;
    try {
      if (x != 0 || y != 0) hit = AutomationElement.FromPoint(new System.Windows.Point(x, y));
    } catch { }
    if (wanted.Length == 0) return hit;
    // The point usually lands on a child of the named control.
    try {
      var e = hit;
      for (int i = 0; e != null && i < 4; i++) {
        var kind = e.Current.ControlType;
        if (i > 0 && (kind == ControlType.Document || kind == ControlType.Window)) break;
        string n = Clean(e.Current.Name);
        if (n.Length > 0 && (n == wanted || n.IndexOf(wanted, StringComparison.OrdinalIgnoreCase) >= 0)) return e;
        e = TreeWalker.ControlViewWalker.GetParent(e);
      }
    } catch { }
    try {
      IntPtr front = GetForegroundWindow();
      if (front != IntPtr.Zero) {
        var cond = new AndCondition(
          new PropertyCondition(AutomationElement.NameProperty, name),
          new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
        var found = AutomationElement.FromHandle(front).FindFirst(TreeScope.Descendants, cond);
        if (found != null) {
          var r = found.Current.BoundingRectangle;
          if ((x == 0 && y == 0) || r.Contains(new System.Windows.Point(x, y))) return found;
        }
      }
    } catch { }
    return hit;
  }
  public static string Act(string name, string pattern, string value, int x, int y) {
    var el = FindNamed(name ?? "", x, y);
    if (el == null) return "fallback";
    try {
      if (pattern == "setvalue") {
        object raw;
        if (el.TryGetCurrentPattern(ValuePattern.Pattern, out raw)) {
          ((ValuePattern)raw).SetValue(value ?? "");
          return "setvalue";
        }
        return "fallback";
      }
      if (pattern == "select") {
        object raw;
        if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out raw)) {
          ((SelectionItemPattern)raw).Select();
          return "select";
        }
        return "fallback";
      }
      object inv;
      if (el.TryGetCurrentPattern(InvokePattern.Pattern, out inv)) {
        ((InvokePattern)inv).Invoke();
        return "invoke";
      }
      object tog;
      if (el.TryGetCurrentPattern(TogglePattern.Pattern, out tog)) {
        ((TogglePattern)tog).Toggle();
        return "invoke";
      }
      object sel;
      if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out sel)) {
        ((SelectionItemPattern)sel).Select();
        return "select";
      }
      return "none";
    } catch { }
    return "fallback";
  }
}
"@
} catch {
  $uiaError = $_.Exception.Message
}
[HostInput]::Write('{"ok":true,"ready":true}')
function Emit($obj) { [HostInput]::Write(($obj | ConvertTo-Json -Compress -Depth 4)) }
# People say "OBS Studio", not a full path to obs64.exe. Exact files,
# commands on PATH and URI schemes launch as given; anything else is looked up in the Start menu.
function Resolve-LaunchTarget([string]$name) {
  $name = $name.Trim()
  if ((Test-Path -LiteralPath $name) -or (Get-Command $name -ErrorAction SilentlyContinue) -or ($name -match '^[A-Za-z][A-Za-z0-9+.-]*:')) { return $name }
  $needle = [WildcardPattern]::Escape(($name -replace '\.(exe|lnk)$', '').Trim())
  $apps = @(Get-StartApps | Where-Object { $_.Name })
  $hit = @($apps | Where-Object { $_.Name -like $needle }) + @($apps | Where-Object { $_.Name -like "$needle*" }) + @($apps | Where-Object { $_.Name -like "*$needle*" }) | Select-Object -First 1
  if ($hit) { return "shell:AppsFolder\$($hit.AppID)" }
  $near = ($apps | Select-Object -First 400 | Where-Object { $_.Name.Substring(0, 1) -eq $name.Substring(0, 1) } | Select-Object -First 6 -ExpandProperty Name) -join ", "
  throw "No installed app matches '$name'." + $(if ($near) { " Apps starting with the same letter: $near." } else { "" })
}
function Find-MatchingWindow([string]$name, [int]$ignorePid = 0) {
  $clean = ($name -replace '\.(exe|lnk)$', '').Trim()
  if (-not $clean -or ($clean -match '^[A-Za-z][A-Za-z0-9+.-]*:') -or ($clean -match '[\\/]')) { return $null }
  $tokens = @($clean -split '\s+' | Where-Object { $_.Length -ge 3 -and $_ -notmatch '^(studio|app|desktop|microsoft|google|for|windows)$' })
  $procs = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) })
  foreach ($p in $procs) {
    if ($p.ProcessName -ieq $clean -or $p.MainWindowTitle -like "*$clean*") { return $p }
  }
  foreach ($tok in $tokens) {
    foreach ($p in $procs) {
      if ($p.ProcessName -like "*$tok*" -or $p.MainWindowTitle -match "(?i)\b$([Regex]::Escape($tok))\b") { return $p }
    }
  }
  return $null
}
function Get-TargetProcessName([string]$resolved) {
  $leaf = ($resolved -split '[\\/]')[-1]
  if ($leaf -match '\.exe$') { return [IO.Path]::GetFileNameWithoutExtension($leaf) }
  return ""
}
# When the exe is known, match running copies by process name: a window title such as
# a browser tab "OBS tutorial" must not count as OBS being open.
function Invoke-Launch([string]$name, [int]$ignorePid = 0) {
  $resolved = $null
  $resolveError = $null
  try { $resolved = Resolve-LaunchTarget $name } catch { $resolveError = $_.Exception.Message }
  $procName = if ($resolved) { Get-TargetProcessName $resolved } else { "" }
  if ($procName) {
    $running = @(Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $ignorePid -le 0 -or $_.Id -ne $ignorePid })
    $shown = $running | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | Select-Object -First 1
    if ($shown) {
      [void][HostInput]::FocusHandle($shown.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "already open; brought it to the front ($($shown.MainWindowTitle))"
    }
    if ($running.Count -gt 0) {
      $title = [HostInput]::RestoreProcessWindow([int[]]@($running | ForEach-Object { $_.Id }))
      if ($title) {
        Start-Sleep -Milliseconds 200
        return "was already running (hidden in the tray); brought its window back ($title)"
      }
    }
  } else {
    $existing = Find-MatchingWindow $name $ignorePid
    if ($existing) {
      [void][HostInput]::FocusHandle($existing.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "already open; brought it to the front ($($existing.MainWindowTitle))"
    }
  }
  if (-not $resolved) { throw $resolveError }
  Start-Process -FilePath $resolved | Out-Null
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 100
    $win = if ($procName) {
      Get-Process -Name $procName -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) } | Select-Object -First 1
    } else { Find-MatchingWindow $name $ignorePid }
    if ($win) {
      [void][HostInput]::FocusHandle($win.MainWindowHandle)
      Start-Sleep -Milliseconds 120
      return "opened ($($win.MainWindowTitle))"
    }
  }
  return "started; its window has not appeared yet, take a screenshot to check"
}
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $msg = $line | ConvertFrom-Json
    $ignorePid = if ($null -ne $msg.ignorePid) { [int]$msg.ignorePid } else { 0 }
    switch ($msg.op) {
      "move" { [HostInput]::Move([int]$msg.x, [int]$msg.y); Emit @{ ok = $true } }
      "click" { [HostInput]::Click([string]$msg.button, [int]$msg.count); Emit @{ ok = $true } }
      "scroll" { [HostInput]::Wheel([int]$msg.dy); Emit @{ ok = $true } }
      "type" { [HostInput]::Type([string]$msg.text); Emit @{ ok = $true } }
      "key" { [HostInput]::Key(@($msg.tokens)); Emit @{ ok = $true } }
      "drag" {
        $encoded = (@($msg.points) | ForEach-Object { "$([int]$_.x),$([int]$_.y)" }) -join ";"
        [HostInput]::DragPath($encoded)
        Emit @{ ok = $true }
      }
      "windows" {
        $rows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -and ($ignorePid -le 0 -or $_.Id -ne $ignorePid) } | ForEach-Object {
          @{ id = "$($_.Id)"; title = $_.MainWindowTitle; app = $_.ProcessName }
        })
        Emit @{ ok = $true; windows = $rows }
      }
      "front" { Emit @{ ok = $true; title = [HostInput]::FrontTitle($ignorePid) } }
      "focus" { [HostInput]::Focus([int]$msg.id); Emit @{ ok = $true } }
      "launch" { $detail = Invoke-Launch ([string]$msg.target) $ignorePid; Emit @{ ok = $true; detail = "$detail" } }
      "nameat" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        Emit @{ ok = $true; name = [string][HostUia]::NameAt([int]$msg.x, [int]$msg.y) }
      }
      "uiact" {
        if ($uiaError) { Emit @{ ok = $true; detail = "fallback" }; break }
        $used = [string][HostUia]::Act([string]$msg.name, [string]$msg.pattern, [string]$msg.value, [int]$msg.x, [int]$msg.y)
        Emit @{ ok = $true; detail = $used }
      }
      "windowat" {
        Emit @{ ok = $true; window = [HostInput]::InspectPoint([int]$msg.x, [int]$msg.y, $ignorePid) }
      }
      "elements" {
        if ($uiaError) { throw "UI Automation is unavailable: $uiaError" }
        $fPid = 0
        $fTitle = ""
        $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
        Emit @{ ok = $true; elements = @([HostUia]::List($front, $fPid, $fTitle)) }
      }
      "ocr" {
        if ($ocrError -or -not $ocrEngine) { throw "OCR is unavailable: $ocrError" } 
        Emit @{ ok = $true; lines = @(Read-OcrLines ([string]$msg.path)) }
      }
      "perceive" {
        $uiaTask = $null
        $fTitle = ""
        if (-not $uiaError) {
          $fPid = 0
          $front = [HostInput]::ActiveAppWindow($ignorePid, [ref]$fPid, [ref]$fTitle)
          $uiaTask = [HostUia]::ListAsync($front, $fPid, $fTitle)
        }
        $ocrLines = @()
        if (-not $ocrError -and $ocrEngine -and $msg.path) {
          try { $ocrLines = @(Read-OcrLines ([string]$msg.path)) } catch { $ocrLines = @() }
        }
        $els = @()
        if ($uiaTask) {
          try { $els = @($uiaTask.GetAwaiter().GetResult()) } catch { $els = @() }
        }
        if (-not $fTitle) { $fTitle = [HostInput]::FrontTitle($ignorePid) }
        Emit @{ ok = $true; elements = $els; lines = $ocrLines; title = $fTitle }
      }
      "grab" {
        [HostInput]::Grab([int]$msg.x, [int]$msg.y, [int]$msg.w, [int]$msg.h, [string]$msg.path)
        Emit @{ ok = $true }
      }
      "settle" {
        $how = [HostInput]::Settle([int]$msg.x, [int]$msg.y, [int]$msg.w, [int]$msg.h, [int]$msg.ms)
        Emit @{ ok = $true; detail = $how }
      }
      "openurl" {
        $info = New-Object System.Diagnostics.ProcessStartInfo
        $info.UseShellExecute = $true
        if ($msg.browser) {
          $info.FileName = [string]$msg.browser
          $browser = ([string]$msg.browser).ToLowerInvariant()
          if ($browser -eq "chrome" -or $browser -eq "msedge" -or $browser -eq "brave") {
            $info.Arguments = "--remote-debugging-port=9222 " + [char]34 + [string]$msg.url + [char]34
          } else {
            $info.Arguments = [char]34 + [string]$msg.url + [char]34
          }
        } else {
          $info.FileName = [string]$msg.url
        }
        $proc = [System.Diagnostics.Process]::Start($info)
        if ($proc) { $proc.Dispose() }
        if ($msg.browser) {
          for ($i = 0; $i -lt 20; $i++) 
            Start-Sleep -Milliseconds 50
            $win = Get-Process -Name ([string]$msg.browser) -ErrorAction SilentlyContinue | Where-Object $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle | Select-Object -First 1
            if ($win) { [void][HostInput]::FocusHandle($win.MainWindowHandle); break }
        }
        Emit @{ ok = $true }
      }
      "release" { [HostInput]::Release(); Emit @{ ok = $true } }
      default { Emit @{ ok = $false; error = "unknown op" } }
    }
  } catch {
    Emit @{ ok = $false; error = $_.Exception.Message }
  }
}
`;

const POSIX_HELPER = String.raw`
import json, sys, subprocess, shutil, os
platform = sys.platform
last = [0.0, 0.0]
cg = None
if platform == "darwin":
    import ctypes
    cg = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    cf = ctypes.cdll.LoadLibrary("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    class CGPoint(ctypes.Structure):
        _fields_ = [("x", ctypes.c_double), ("y", ctypes.c_double)]
    cg.CGEventCreateMouseEvent.restype = ctypes.c_void_p
    cg.CGEventCreateMouseEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, CGPoint, ctypes.c_uint32]
    cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]
    cg.CFRelease.argtypes = [ctypes.c_void_p]
    cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
    cg.CGEventCreateKeyboardEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]
    cg.CGEventKeyboardSetUnicodeString.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p]
    cg.CGEventSetFlags.argtypes = [ctypes.c_void_p, ctypes.c_uint64]

def emit(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

def post_mouse(kind, x, y, button=0):
    ev = cg.CGEventCreateMouseEvent(None, kind, CGPoint(float(x), float(y)), button)
    cg.CGEventPost(0, ev)
    cg.CFRelease(ev)

MAC_KEY = {
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "o": 31, "u": 32,
    "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46,
    "1": 18, "2": 19, "3": 20, "4": 21, "5": 23, "6": 22, "7": 26, "8": 28, "9": 25, "0": 29,
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
}
MAC_MOD = {"ctrl": 1 << 18, "shift": 1 << 17, "alt": 1 << 19, "meta": 1 << 20}

def darwin_key(tokens):
    flags = 0
    for token in tokens[:-1]:
        flags |= MAC_MOD.get(token, 0)
    code = MAC_KEY.get(tokens[-1], 0)
    for down in (True, False):
        ev = cg.CGEventCreateKeyboardEvent(None, code, down)
        cg.CGEventSetFlags(ev, flags)
        cg.CGEventPost(0, ev)
        cg.CFRelease(ev)

def darwin_type(text):
    for ch in text:
        encoded = ch.encode("utf-16-le")
        buf = ctypes_buf(encoded)
        ev = cg.CGEventCreateKeyboardEvent(None, 0, True)
        cg.CGEventKeyboardSetUnicodeString(ev, 1, buf)
        cg.CGEventPost(0, ev)
        cg.CFRelease(ev)

def ctypes_buf(encoded):
    import ctypes
    return ctypes.create_string_buffer(encoded)

def xdo(*args):
    if not shutil.which("xdotool"):
        raise RuntimeError("xdotool is not installed")
    subprocess.run(["xdotool", *args], check=True)

def handle(msg):
    op = msg.get("op")
    if op == "move":
        last[0], last[1] = float(msg["x"]), float(msg["y"])
        if platform == "darwin":
            post_mouse(5, last[0], last[1])
        else:
            xdo("mousemove", str(int(last[0])), str(int(last[1])))
    elif op == "click":
        count = int(msg.get("count") or 1)
        button = msg.get("button") or "left"
        if platform == "darwin":
            down, up = (3, 4) if button == "right" else (1, 2)
            b = 1 if button == "right" else 0
            for _ in range(count):
                post_mouse(down, last[0], last[1], b)
                post_mouse(up, last[0], last[1], b)
        else:
            code = "3" if button == "right" else "1"
            for _ in range(count):
                xdo("click", code)
    elif op == "drag":
        points = msg.get("points") or []
        if platform == "darwin" and points:
            x, y = points[0]["x"], points[0]["y"]
            post_mouse(1, x, y)
            for point in points:
                post_mouse(6, point["x"], point["y"])
            end = points[-1]
            post_mouse(2, end["x"], end["y"])
            last[0], last[1] = end["x"], end["y"]
        elif points:
            xdo("mousedown", "1")
            for point in points:
                xdo("mousemove", str(int(point["x"])), str(int(point["y"])))
            xdo("mouseup", "1")
    elif op == "scroll":
        dy = int(msg.get("dy") or 0)
        if platform == "darwin":
            import ctypes
            cg.CGEventCreateScrollWheelEvent.restype = ctypes.c_void_p
            cg.CGEventCreateScrollWheelEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_uint32, ctypes.c_int32]
            ev = cg.CGEventCreateScrollWheelEvent(None, 0, 1, int(dy / 120) or (1 if dy > 0 else -1))
            cg.CGEventPost(0, ev)
            cg.CFRelease(ev)
        else:
            xdo("click", "--repeat", str(max(1, abs(dy) // 120)), "4" if dy > 0 else "5")
    elif op == "type":
        if platform == "darwin":
            darwin_type(str(msg.get("text") or ""))
        else:
            xdo("type", "--delay", "0", "--", str(msg.get("text") or ""))
    elif op == "key":
        tokens = [str(token) for token in (msg.get("tokens") or [])]
        if platform == "darwin":
            darwin_key(tokens)
        else:
            xdo("key", "--", "+".join(tokens))
    elif op == "windows":
        emit({"ok": True, "windows": list_windows()})
        return
    elif op == "front":
        emit({"ok": True, "title": front_title()})
        return
    elif op == "focus":
        focus(str(msg.get("id") or ""))
    elif op == "launch":
        launch(str(msg.get("target") or ""))
    elif op == "release":
        pass
    else:
        raise RuntimeError("unknown op")
    emit({"ok": True})

def list_windows():
    if platform == "darwin":
        script = 'tell application "System Events" to get {unix id, name} of processes whose background only is false'
        raw = subprocess.run(["osascript", "-e", script], capture_output=True, text=True)
        rows = []
        if raw.returncode == 0:
            text = raw.stdout.strip()
            # osascript returns two lists; fall back to names only when parsing is awkward
            names = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of processes whose background only is false'], capture_output=True, text=True)
            ids = subprocess.run(["osascript", "-e", 'tell application "System Events" to get unix id of processes whose background only is false'], capture_output=True, text=True)
            name_list = [part.strip() for part in names.stdout.split(",") if part.strip()]
            id_list = [part.strip() for part in ids.stdout.split(",") if part.strip()]
            for index, name in enumerate(name_list):
                rows.append({"id": id_list[index] if index < len(id_list) else name, "title": name, "app": name})
        return rows
    if not shutil.which("wmctrl"):
        return []
    raw = subprocess.run(["wmctrl", "-lp"], capture_output=True, text=True)
    rows = []
    for line in raw.stdout.splitlines():
        parts = line.split(None, 4)
        if len(parts) >= 5:
            rows.append({"id": parts[0], "title": parts[4], "app": parts[2]})
    return rows

def front_title():
    if platform == "darwin":
        raw = subprocess.run(["osascript", "-e", 'tell application "System Events" to get name of first process whose frontmost is true'], capture_output=True, text=True)
        return raw.stdout.strip()
    if not shutil.which("xdotool"):
        return ""
    raw = subprocess.run(["xdotool", "getactivewindow", "getwindowname"], capture_output=True, text=True)
    return raw.stdout.strip()

def focus(window_id):
    if platform == "darwin":
        subprocess.run(["osascript", "-e", f'tell application "System Events" to set frontmost of (first process whose unix id is {int(window_id)}) to true'], check=True)
        return
    if shutil.which("wmctrl"):
        subprocess.run(["wmctrl", "-ia", window_id], check=True)
        return
    raise RuntimeError("cannot focus windows on this system")

def launch(target):
    if platform == "darwin":
        if target.startswith("/"):
            subprocess.run(["open", target], check=True)
        else:
            subprocess.run(["open", "-a", target], check=True)
        return
    if shutil.which(target):
        subprocess.Popen([target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    if shutil.which("gtk-launch"):
        subprocess.Popen(["gtk-launch", target], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return
    raise RuntimeError("cannot launch " + target)

emit({"ok": True, "ready": True})
for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    try:
        handle(json.loads(line))
    except Exception as exc:
        emit({"ok": False, "error": str(exc)[:300]})
`;
