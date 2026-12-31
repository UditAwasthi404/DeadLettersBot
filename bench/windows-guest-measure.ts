/**
 * Live Windows measurement driver.
 * Every entry refuses a physical host before Notepad is opened or input is sent.
 * Results are live only inside an attested disposable guest.
 */
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { InterruptOutcome, MeasureDriver, SampleOutcome } from "./pc-driver-measure.ts";
import type { TakeoverState } from "./pc-driver-measure.ts";
import { classifyLiveHost, probeWindowsHost } from "./windows-isolation.ts";

async function assertDisposableGuest(): Promise<void> {
  if (process.platform !== "win32") throw new Error("Disposable Windows adapter requires win32");
  const hardware = classifyLiveHost(await probeWindowsHost());
  if (!hardware.ok) throw new Error(`${hardware.reason}. Refusing to launch or observe apps on this desktop.`);
  if (process.env.AGENTOS_DISPOSABLE_GUEST !== "1") {
    throw new Error("Set AGENTOS_DISPOSABLE_GUEST=1 only inside the disposable Windows guest");
  }
}

const exec = promisify(execFile);

async function powershell(script: string): Promise<string> {
  const { stdout } = await exec(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 20_000, windowsHide: true },
  );
  return stdout.trim();
}

async function notepadText(): Promise<string> {
  return powershell(
    "Add-Type -AssemblyName UIAutomationClient; $root = [System.Windows.Automation.AutomationElement]::RootElement; $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Text Editor'); $edit = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond); if (-not $edit) { '' } else { $pattern = $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); if ($pattern) { $pattern.Current.Value } else { '' } }",
  );
}

async function ensureNotepad(): Promise<void> {
  const running = await powershell(
    "if (Get-Process notepad -ErrorAction SilentlyContinue) { 'yes' } else { '' }",
  );
  if (!running) {
    await exec("notepad.exe", [], { windowsHide: false });
    await powershell("Start-Sleep -Milliseconds 400");
  }
}

export function sampleVerified(cls: string, observed: string, token: string): boolean {
  if (cls === "local-action") return observed.includes(token);
  if (cls === "native-read" || cls === "visible-text") return observed.trim().length > 0;
  return false;
}

export function createGuestMeasureDriver(buildId: string): MeasureDriver {
  return {
    buildId,
    provenance: "live",
    description: "Disposable-guest Notepad reads and independently checked typing",
    classes: ["local-action", "native-read", "visible-text"],
    async coldStart() {
      await assertDisposableGuest();
      await powershell("Get-Process notepad -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue");
      await ensureNotepad();
    },
    async sample(cls): Promise<SampleOutcome> {
      await assertDisposableGuest();
      await ensureNotepad();
      if (cls === "native-read" || cls === "visible-text") {
        const present = await powershell(
          "Add-Type -AssemblyName UIAutomationClient; $root = [System.Windows.Automation.AutomationElement]::RootElement; $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'Text Editor'); if ($root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)) { 'yes' } else { '' }",
        );
        return present
          ? { status: "verified", path: "uia" }
          : { status: "failed", path: "uia", reason: "editor-missing" };
      }
      const token = `guest-${Date.now()}`;
      await powershell(
        `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${token}')`,
      );
      const text = await notepadText();
      return sampleVerified("local-action", text, token)
        ? { status: "verified", path: "sendkeys-uia" }
        : { status: "failed", path: "sendkeys-uia", reason: "typed-text-missing" };
    },
    async interrupt(state: TakeoverState, index: number): Promise<InterruptOutcome> {
      await assertDisposableGuest();
      const { measureGuestStop } = await import("./windows-guest-live.ts");
      return measureGuestStop(buildId, state, index);
    },
  };
}
