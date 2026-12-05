/**
 * Windows desktop control. UI Automation is read first. A screenshot is the
 * fallback when that tree is empty. Irreversible names stop for confirmation.
 * This host is Linux, so the PowerShell path is not executed here.
 */

import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type DesktopProbe, desktopAccessibilityPlan } from "./a11y-desktop.ts";
import { needsIrreversibleConfirm } from "./agent-harness.ts";

const exec = promisify(execFile);

export interface UiNode {
  name: string;
  controlType: string;
  automationId: string;
}

const READ_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient
$root = [System.Windows.Automation.AutomationElement]::RootElement
$script:count = 0
function Walk($el, $depth) {
  if ($script:count -ge 80 -or $depth -gt 3) { return }
  $name = ([string]$el.Current.Name) -replace "[\\r\\n\\t]", " "
  $type = [string]$el.Current.ControlType.ProgrammaticName
  $id = ([string]$el.Current.AutomationId) -replace "[\\r\\n\\t]", " "
  if ($name -or $id) {
    Write-Output ($name + "\`t" + $type + "\`t" + $id)
    $script:count++
  }
  if ($depth -ge 3) { return }
  $kids = $el.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($kid in $kids) { Walk $kid ($depth + 1) }
}
Walk $root 0
`;

const INVOKE_SCRIPT = `
Add-Type -AssemblyName UIAutomationClient
$want = $env:KITTY_UIA_NAME
if (-not $want) { Write-Error "missing name"; exit 2 }
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $want)
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if (-not $el) { Write-Error "not found"; exit 3 }
$pattern = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
$pattern.Invoke()
Write-Output "invoked"
`;

const SHOT_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
$graphics = [System.Drawing.Graphics]::FromImage($bmp)
$graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save($env:KITTY_SHOT, [System.Drawing.Imaging.ImageFormat]::Png)
$graphics.Dispose()
$bmp.Dispose()
Write-Output $env:KITTY_SHOT
`;

export function parseWindowsUiDump(stdout: string): UiNode[] {
  const nodes: UiNode[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [name = "", controlType = "", automationId = ""] = trimmed.split("\t");
    if (!name && !automationId) continue;
    nodes.push({
      name: name.slice(0, 160),
      controlType: controlType.slice(0, 80),
      automationId: automationId.slice(0, 80),
    });
  }
  return nodes.slice(0, 80);
}

export function desktopObservation(
  probe: DesktopProbe,
  nodes: readonly UiNode[],
): {
  modality: "text" | "screenshot";
  reason: string;
} {
  if (probe.platform === "win32" && probe.api === "UI Automation" && nodes.length > 0) {
    return { modality: "text", reason: "UI Automation tree" };
  }
  return {
    modality: "screenshot",
    reason: nodes.length === 0 ? "UI Automation tree was empty" : probe.reason,
  };
}

async function runPowerShell(script: string, env: NodeJS.ProcessEnv): Promise<string> {
  const { stdout } = await exec(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { timeout: 8_000, env, windowsHide: true },
  );
  return stdout;
}

/** Read the Windows UI Automation tree, or say why this host cannot. */
export async function readWindowsDesktop(query?: string): Promise<Record<string, unknown>> {
  const probe = desktopAccessibilityPlan(process.platform);
  if (query && needsIrreversibleConfirm(query)) {
    return {
      ok: false,
      askUser: true,
      action: "desktop",
      probe,
      message: `Confirm before activating "${query.slice(0, 80)}". Nothing was clicked.`,
    };
  }
  if (probe.platform !== "win32") {
    const observation = desktopObservation(probe, []);
    return {
      ok: false,
      action: "desktop",
      probe,
      nodes: [],
      modality: observation.modality,
      reason: observation.reason,
      message: probe.reason,
    };
  }
  try {
    const stdout = await runPowerShell(READ_SCRIPT, process.env);
    const nodes = parseWindowsUiDump(stdout);
    const observation = desktopObservation({ ...probe, available: nodes.length > 0 }, nodes);
    if (observation.modality === "screenshot") {
      const dir = mkdtempSync(join(tmpdir(), "kitty-desktop-"));
      const shot = join(dir, "screen.png");
      await runPowerShell(SHOT_SCRIPT, { ...process.env, KITTY_SHOT: shot }).catch(() => "");
      return {
        ok: false,
        action: "desktop",
        probe,
        nodes,
        modality: "screenshot",
        reason: observation.reason,
        screenshotPath: shot,
      };
    }
    if (query) {
      await runPowerShell(INVOKE_SCRIPT, { ...process.env, KITTY_UIA_NAME: query });
      return {
        ok: true,
        action: "desktop",
        probe,
        invoked: query,
        nodes,
        modality: "text",
        reason: observation.reason,
      };
    }
    return {
      ok: true,
      action: "desktop",
      probe,
      nodes,
      modality: "text",
      reason: observation.reason,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return {
      ok: false,
      action: "desktop",
      probe,
      modality: "screenshot",
      reason: message || "UI Automation failed",
      message: message || "UI Automation failed",
    };
  }
}
