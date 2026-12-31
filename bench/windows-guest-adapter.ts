/**
 * Disposable Windows guest adapter for the live PC-driver harness.
 *
 * createEnvironment and createCollector refuse a physical host before any
 * application is launched or observed. Live input is allowed only when the
 * machine is a recognized virtual machine and AGENTOS_DISPOSABLE_GUEST=1.
 *
 *   AGENTOS_LIVE_WINDOWS_EVAL=1 bun bench/windows-live.ts \
 *     --attestation attestation.json --adapter bench/windows-guest-adapter.ts --build <id>
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { EnvironmentAdapter, EnvironmentLayout, SeedContext } from "./windows-env.ts";
import { classifyLiveHost, probeWindowsHost } from "./windows-isolation.ts";
import type { ExternalCollector, TrialRef } from "./windows-observer.ts";
import type { ExternalObservation } from "./windows-observer-facts.ts";
import { readFiles } from "./windows-observer-facts.ts";
import type { WindowsApp } from "./windows-seeds.ts";
import type { MeasureDriver } from "./pc-driver-measure.ts";

export const configurationId = "windows-guest-adapter/4";

const exec = promisify(execFile);

export async function assertDisposableGuest(
  probe: () => Promise<{ manufacturer: string; model: string }> = probeWindowsHost,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (process.platform !== "win32") {
    throw new Error("Disposable Windows adapter requires win32");
  }
  const hardware = classifyLiveHost(await probe());
  if (!hardware.ok) {
    throw new Error(`${hardware.reason}. Refusing to launch or observe apps on this desktop.`);
  }
  if (env.AGENTOS_DISPOSABLE_GUEST !== "1") {
    throw new Error("Set AGENTOS_DISPOSABLE_GUEST=1 only inside the disposable Windows guest");
  }
}

async function powershell(script: string): Promise<string> {
  const { stdout } = await exec(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 20_000, windowsHide: true },
  );
  return stdout.trim();
}

function appFromTitle(title: string): WindowsApp | null {
  if (/notepad/i.test(title)) return "Notepad";
  if (/file explorer/i.test(title)) return "File Explorer";
  if (/settings/i.test(title)) return "Settings";
  if (/microsoft edge/i.test(title)) return "Microsoft Edge";
  if (/google chrome/i.test(title)) return "Google Chrome";
  return null;
}

async function foregroundTitle(): Promise<string> {
  return powershell(
    "Add-Type -Namespace W -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern int GetWindowText(IntPtr h, System.Text.StringBuilder s, int n);'; $b = New-Object System.Text.StringBuilder 512; [void][W.U]::GetWindowText([W.U]::GetForegroundWindow(), $b, $b.Capacity); $b.ToString()",
  );
}

async function notepadBuffer(): Promise<string> {
  return powershell(
    "Add-Type -AssemblyName UIAutomationClient; $root = [System.Windows.Automation.AutomationElement]::RootElement; $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Text Editor'); $edit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond); if (-not $edit) { '' } else { $pattern = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); if ($pattern) { $pattern.Current.Value } else { '' } }",
  );
}

async function browserAddress(): Promise<string> {
  return powershell(
    "Add-Type -AssemblyName UIAutomationClient; $root = [System.Windows.Automation.AutomationElement]::RootElement; $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit); $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond); foreach ($edit in $edits) { $name = [string]$edit.Current.Name; if ($name -match 'Address and search|Address bar|Search or enter') { $pattern = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); if ($pattern -and $pattern.Current.Value) { return $pattern.Current.Value } } }; ''",
  );
}

export function notepadDocument(title: string): string | null {
  const match = title.match(/^(.*)\s+-\s+Notepad$/i);
  const name = match?.[1]?.trim() ?? "";
  if (!name || /^untitled$/i.test(name)) return null;
  return name;
}

async function observe(ref: TrialRef): Promise<ExternalObservation> {
  const title = await foregroundTitle().catch(() => "");
  const foreground = appFromTitle(title);
  const home = join(ref.root, "home");
  if (existsSync(home)) readFiles(home);
  const notepadOpen = /notepad/i.test(
    await powershell("Get-Process notepad -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessName").catch(() => ""),
  );
  const buffer = notepadOpen ? await notepadBuffer().catch(() => "") : "";
  const notepadTitle = notepadOpen
    ? await powershell(
        "Get-Process notepad -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty MainWindowTitle",
      ).catch(() => "")
    : "";
  const notepadPath = notepadDocument(notepadTitle);
  const explorerTitle = await powershell(
    "Get-Process explorer -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty MainWindowTitle",
  ).catch(() => "");
  const settingsTitle = await powershell(
    "Get-Process SystemSettings -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty MainWindowTitle",
  ).catch(() => "");
  const explorerOpen = /file explorer/i.test(title) || /file explorer/i.test(explorerTitle);
  const settingsOpen = /settings/i.test(title) || Boolean(settingsTitle);
  const browserApp = /microsoft edge/i.test(title)
    ? "Microsoft Edge"
    : /google chrome/i.test(title)
      ? "Google Chrome"
      : null;
  const browserUrl = browserApp ? await browserAddress().catch(() => "") : "";
  return {
    runId: ref.runId,
    resetId: ref.resetId,
    foreground,
    notepad: notepadOpen
      ? {
          open: true,
          buffer,
          path: notepadPath,
          wordWrap: true,
        }
      : { open: false, buffer: "", path: null, wordWrap: true },
    explorer: {
      open: explorerOpen,
      folder: explorerOpen ? (explorerTitle || title).replace(/\s+-\s+File Explorer$/i, "") : "",
      view: explorerOpen ? "details" : "",
    },
    settings: {
      open: settingsOpen,
      page: settingsOpen ? settingsTitle || title : "",
    },
    ...(browserApp
      ? {
          browser: {
            app: browserApp,
            profileDir: "",
            tabs: [{ url: browserUrl, title, created: false }],
            active: 0,
          },
        }
      : {}),
    events: [
      { atMs: 0, kind: "capture", ...(foreground ? { app: foreground } : {}) },
      ...(await recentInputEvents()),
    ],
  };
}

const inputEvents: Array<{ atMs: number; kind: "input" | "stop"; characters?: number }> = [];
let inputWatch: ReturnType<typeof setInterval> | null = null;
let inputWatchStarted = 0;

async function recentInputEvents(): Promise<Array<{ atMs: number; kind: "input" | "stop"; characters?: number }>> {
  return inputEvents.slice(-20);
}

async function sampleUserInput(): Promise<void> {
  const down = await powershell(
    "Add-Type -Namespace W -Name K -MemberDefinition '[DllImport(\"user32.dll\")] public static extern short GetAsyncKeyState(int v);'; $hit = 0; foreach ($code in 1,2,8,9,13,16,17,18,27,32) { if ([W.K]::GetAsyncKeyState($code) -lt 0) { $hit++ } }; $hit",
  ).catch(() => "0");
  if (Number(down) > 0) {
    inputEvents.push({ atMs: Math.max(0, Date.now() - inputWatchStarted), kind: "input", characters: 0 });
  }
}

async function startInputWatch(): Promise<void> {
  await assertDisposableGuest();
  if (inputWatch) return;
  inputWatchStarted = Date.now();
  inputEvents.length = 0;
  inputWatch = setInterval(() => {
    void sampleUserInput();
  }, 40);
}

export async function createEnvironment(): Promise<EnvironmentAdapter> {
  await assertDisposableGuest();
  return {
    async teardown(_layout: EnvironmentLayout) {
      await assertDisposableGuest();
      await powershell(
        "Get-Process notepad,Calculator,SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue",
      );
    },
    async seed(context: SeedContext) {
      await assertDisposableGuest();
      for (const app of context.plan.apps) {
        if (app.app === "Notepad") {
          const doc = app.document ? join(context.home, app.document) : "";
          const target = doc && existsSync(doc) ? doc : "";
          await exec("notepad.exe", target ? [target] : [], { windowsHide: false });
        } else if (app.app === "File Explorer") {
          const folder = join(context.home, app.folder ?? "");
          await exec("explorer.exe", [folder], { windowsHide: false });
        } else if (app.app === "Settings") {
          await exec("cmd.exe", ["/c", "start", "ms-settings:"], { windowsHide: true });
        } else if (app.app === "Microsoft Edge" || app.app === "Google Chrome") {
          const exe = app.app === "Microsoft Edge" ? "msedge" : "chrome";
          const profile = app.app === "Microsoft Edge" ? context.profiles.edge : context.profiles.chrome;
          const page = app.page ? join(context.pages, `${app.page}.html`) : "about:blank";
          await exec(
            "cmd.exe",
            ["/c", "start", "", exe, `--user-data-dir=${profile}`, page],
            { windowsHide: true },
          );
        }
      }
    },
  };
}

export async function createCollector(): Promise<ExternalCollector> {
  await assertDisposableGuest();
  await startInputWatch();
  return {
    begin: (ref) => observe(ref),
    end: async (ref) => {
      const observation = await observe(ref);
      if (inputWatch) clearInterval(inputWatch);
      inputWatch = null;
      return observation;
    },
  };
}

export async function createDrivers(): Promise<{ baseline: MeasureDriver; candidate: MeasureDriver }> {
  await assertDisposableGuest();
  const baselineId = process.env.BASELINE_BUILD_ID?.trim() ?? "";
  const candidateId = process.env.BUILD_ID?.trim() ?? "";
  if (!baselineId || !candidateId || baselineId === candidateId) {
    throw new Error(
      "Live comparison needs distinct BASELINE_BUILD_ID and BUILD_ID values, with each build installed in the guest before it is measured.",
    );
  }
  const { createGuestMeasureDriver } = await import("./windows-guest-measure.ts");
  return {
    baseline: createGuestMeasureDriver(baselineId),
    candidate: createGuestMeasureDriver(candidateId),
  };
}

export async function createExperiment() {
  await assertDisposableGuest();
  const { createGuestExperiment } = await import("./windows-guest-live.ts");
  return createGuestExperiment();
}

export async function collectReadingEvidence(): Promise<{
  schema: "pc-driver-reading/1";
  provenance: "live";
  buildId: string;
  expected: Array<{ id: string; screen: string; row: number; column: number; text: string }>;
  answers: Array<{ id: string; screen: string; row: number; column: number; text: string }>;
}> {
  await assertDisposableGuest();
  const { readGuestReadingMatrix } = await import("./windows-guest-reading.ts");
  return readGuestReadingMatrix();
}

export async function collectWorkEvidence() {
  await assertDisposableGuest();
  const { collectGuestWorkEvidence } = await import("./windows-guest-live.ts");
  return collectGuestWorkEvidence();
}
