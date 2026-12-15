/**
 * OS input for the master bot. Runs in the Electron main process, never the renderer.
 *
 * Screenshots stay in host-session.ts (Electron desktopCapturer). This helper is a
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
import type { PointerSpace } from "./host-computer";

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
  launchApp(target: string): Promise<void>;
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
  windows?: Array<{ id?: string; title?: string; app?: string }>;
};

export function createHostDriver(helperDir: string): HostDriver {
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
      child?.stdin.write(`${JSON.stringify(body)}\n`);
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
      await request({ op: "launch", target });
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
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder text, int count);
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
  public static string FrontTitle() {
    var handle = GetForegroundWindow();
    var text = new StringBuilder(512);
    GetWindowText(handle, text, text.Capacity);
    return text.ToString();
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
  public static void Focus(int pid) {
    var proc = System.Diagnostics.Process.GetProcessById(pid);
    if (proc.MainWindowHandle == IntPtr.Zero) throw new Exception("window has no handle");
    ShowWindow(proc.MainWindowHandle, 9);
    if (!SetForegroundWindow(proc.MainWindowHandle)) throw new Exception("could not focus window");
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
[HostInput]::Write('{"ok":true,"ready":true}')
function Emit($obj) { [HostInput]::Write(($obj | ConvertTo-Json -Compress -Depth 4)) }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  try {
    $msg = $line | ConvertFrom-Json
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
        $rows = @(Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle } | ForEach-Object {
          @{ id = "$($_.Id)"; title = $_.MainWindowTitle; app = $_.ProcessName }
        })
        Emit @{ ok = $true; windows = $rows }
      }
      "front" { Emit @{ ok = $true; title = [HostInput]::FrontTitle() } }
      "focus" { [HostInput]::Focus([int]$msg.id); Emit @{ ok = $true } }
      "launch" { Start-Process -FilePath ([string]$msg.target); Emit @{ ok = $true } }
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
