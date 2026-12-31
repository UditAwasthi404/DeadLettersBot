/**
 * Continuous local observation for On-PC control.
 * Off unless AGENTOS_HOST_CONTINUOUS_PERCEPTION=1.
 * The loop reads focus and controls. It never sends input.
 */
import { spawn } from "node:child_process";

export interface PerceptionSample {
  at: number;
  front: string;
  controls: string;
  generation: number;
}

export interface PerceptionStats {
  frames: number;
  dropped: number;
  lastAgeMs: number;
  intervalMs: number;
}

export function continuousPerceptionEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.AGENTOS_HOST_CONTINUOUS_PERCEPTION === "1";
}

export function perceptionIntervalMs(active: boolean): number {
  return active ? 50 : 250;
}

/** Caret-only changes keep the same control signature and must not force a replan. */
export function controlSignature(front: string, names: readonly string[]): string {
  return `${front}\n${names.map((name) => name.trim()).filter(Boolean).slice(0, 150).join("|")}`;
}

export function observationInvalidated(previous: PerceptionSample | null, next: PerceptionSample): boolean {
  if (!previous) return false;
  return previous.front !== next.front || previous.controls !== next.controls;
}

export class LatestFrameBuffer {
  private latest: PerceptionSample | null = null;
  private frames = 0;
  private dropped = 0;
  private intervalMs = perceptionIntervalMs(false);

  push(sample: PerceptionSample): void {
    this.frames += 1;
    if (this.latest && sample.generation < this.latest.generation) {
      this.dropped += 1;
      return;
    }
    if (this.latest && sample.generation > this.latest.generation + 1) {
      this.dropped += sample.generation - this.latest.generation - 1;
    }
    this.latest = sample;
  }

  current(now = Date.now()): PerceptionSample | null {
    return this.latest ? { ...this.latest, at: this.latest.at } : null;
  }

  ageMs(now = Date.now()): number {
    return this.latest ? Math.max(0, now - this.latest.at) : Number.POSITIVE_INFINITY;
  }

  setActive(active: boolean): void {
    this.intervalMs = perceptionIntervalMs(active);
  }

  stats(now = Date.now()): PerceptionStats {
    return {
      frames: this.frames,
      dropped: this.dropped,
      lastAgeMs: this.latest ? Math.max(0, now - this.latest.at) : -1,
      intervalMs: this.intervalMs,
    };
  }

  clear(): void {
    this.latest = null;
  }
}

export interface PerceptionSource {
  frontWindow(): Promise<string>;
  elements(): Promise<Array<{ name?: string }>>;
}

export interface ForegroundWatch {
  changed(): boolean;
  stop(): void;
}

/**
 * Windows foreground subscription. It only reads the focused window handle.
 * A failed hook falls back to the caller's poll. It never sends input.
 */
export function startForegroundWatch(
  platform = process.platform,
  spawn: (script: string) => ForegroundWatch | null = spawnWindowsForegroundWatch,
): ForegroundWatch | null {
  if (platform !== "win32") return null;
  return spawn(FOREGROUND_WATCH_SCRIPT);
}

export const FOREGROUND_WATCH_SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AgentosForeground {
  public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);
  [DllImport("user32.dll")] public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);
  [DllImport("user32.dll")] public static extern bool UnhookWinEvent(IntPtr hWinEventHook);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
"@
$script:hook = [IntPtr]::Zero
$callback = [AgentosForeground+WinEventDelegate]{
  param($hook, $eventType, $hwnd, $idObject, $idChild, $thread, $time)
  [Console]::Out.WriteLine("focus")
  [Console]::Out.Flush()
}
$script:hook = [AgentosForeground]::SetWinEventHook(0x0003, 0x0003, [IntPtr]::Zero, $callback, 0, 0, 0)
[Console]::Out.WriteLine("ready")
[Console]::Out.Flush()
try {
  while ($true) { Start-Sleep -Milliseconds 200 }
} finally {
  if ($script:hook -ne [IntPtr]::Zero) { [void][AgentosForeground]::UnhookWinEvent($script:hook) }
}
`;

function spawnWindowsForegroundWatch(script: string): ForegroundWatch | null {
  try {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    let dirty = false;
    child.stdout?.on("data", (chunk: Buffer | string) => {
      if (String(chunk).includes("focus")) dirty = true;
    });
    child.on("error", () => {
      dirty = false;
    });
    return {
      changed() {
        const next = dirty;
        dirty = false;
        return next;
      },
      stop() {
        child.kill();
      },
    };
  } catch {
    return null;
  }
}

/** Polls read-only desktop state into a one-frame buffer. Stop on pause or session end. */
export function startContinuousPerception(
  source: PerceptionSource,
  buffer: LatestFrameBuffer,
  options: { active?: () => boolean; now?: () => number; watch?: ForegroundWatch | null } = {},
): { stop(): void } {
  let stopped = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const now = options.now ?? Date.now;

  const tick = async () => {
    if (stopped) return;
    const active = options.active?.() ?? true;
    buffer.setActive(active);
    try {
      const front = await source.frontWindow();
      const elements = await source.elements();
      if (stopped) return;
      generation += 1;
      buffer.push({
        at: now(),
        front,
        controls: controlSignature(front, elements.map((item) => item.name ?? "")),
        generation,
      });
    } catch {
      // A denied or lost read leaves the previous frame in place.
    }
    if (stopped) return;
    const wait = buffer.stats(now()).intervalMs;
    const started = now();
    const arm = () => {
      if (stopped) return;
      if (options.watch?.changed() || now() - started >= wait) {
        void tick();
        return;
      }
      timer = setTimeout(arm, 20);
    };
    timer = setTimeout(arm, options.watch ? 20 : wait);
  };

  void tick();
  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      options.watch?.stop();
      buffer.clear();
    },
  };
}
