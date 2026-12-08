/**
 * Windows desktop control. UI Automation runs only when AGENTOS_NATIVE_UIA=1
 * or BrowserSession nativeUia is set. The gate defaults off and returns an
 * empty tree without starting PowerShell. A screenshot is the fallback when
 * the live tree is empty. Irreversible names stop for confirmation. Other
 * platforms refuse without calling Windows.
 */

import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { type DesktopProbe, desktopAccessibilityPlan } from "./a11y-desktop.ts";
import { needsIrreversibleConfirm } from "./agent-harness.ts";
import {
  preferredPattern,
  patternInvokeScript,
  desktopMarkBoxes,
  placeDesktopMarks,
} from "./uia-patterns.ts";

const exec = promisify(execFile);

/** Process env that turns on Windows UI Automation. Any other value stays off. */
export const NATIVE_UIA_ENV = "AGENTOS_NATIVE_UIA";

export interface WindowsDesktopOptions {
  /** When set, overrides AGENTOS_NATIVE_UIA. Omit it to follow the env var. */
  nativeUia?: boolean;
  /** Defaults to process.env. Tests pass a closed env so CI never reads the host flag. */
  env?: NodeJS.ProcessEnv;
  /** Defaults to process.platform so tests can exercise the Windows branch without UIA. */
  platform?: NodeJS.Platform;
  /** Replaces powershell.exe. Production omits this. */
  run?: (script: string, env: NodeJS.ProcessEnv) => Promise<string>;
}

export interface UiNode {
  name: string;
  controlType: string;
  automationId: string;
  /** Screen pixels from BoundingRectangle, when the dump includes x,y,w,h. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

const NATIVE_UIA_OFF_MESSAGE =
  "Native Windows UI Automation is gated off. Set AGENTOS_NATIVE_UIA=1 or pass BrowserSession nativeUia: true to enable it. Nothing was read or clicked.";

/** True when this call may start PowerShell UI Automation. Default is off. */
export function nativeUiaEnabled(
  options?: Pick<WindowsDesktopOptions, "nativeUia" | "env">,
): boolean {
  if (typeof options?.nativeUia === "boolean") return options.nativeUia;
  return (options?.env ?? process.env)[NATIVE_UIA_ENV] === "1";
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
    $rect = ""
    try {
      $b = $el.Current.BoundingRectangle
      if ($b.Width -gt 0 -or $b.Height -gt 0) {
        $rect = ([int][Math]::Round($b.X)).ToString() + "," + ([int][Math]::Round($b.Y)).ToString() + "," + ([int][Math]::Round($b.Width)).ToString() + "," + ([int][Math]::Round($b.Height)).ToString()
      }
    } catch {
      $rect = ""
    }
    $line = $name + "\`t" + $type + "\`t" + $id
    if ($rect) { $line = $line + "\`t" + $rect }
    Write-Output $line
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

const BOUNDING_RECT = /^\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*$/;

/** Fourth dump column is x,y,w,h. Lines without it stay name, type, and id. */
function boundingRectangle(
  field: string,
): Pick<UiNode, "x" | "y" | "width" | "height"> | undefined {
  const match = BOUNDING_RECT.exec(field);
  if (!match) return undefined;
  return {
    x: Number(match[1]),
    y: Number(match[2]),
    width: Number(match[3]),
    height: Number(match[4]),
  };
}

export function parseWindowsUiDump(stdout: string): UiNode[] {
  const nodes: UiNode[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const [name = "", controlType = "", automationId = "", rectField = ""] = trimmed.split("\t");
    if (!name && !automationId) continue;
    const rect = boundingRectangle(rectField);
    nodes.push({
      name: name.slice(0, 160),
      controlType: controlType.slice(0, 80),
      automationId: automationId.slice(0, 80),
      ...rect,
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

function nativeUiaGatedResult(probe: DesktopProbe): Record<string, unknown> {
  const reason = "native UI Automation is gated off";
  return {
    ok: false,
    action: "desktop",
    probe: { ...probe, available: false, reason },
    nodes: [],
    synthetic: true,
    modality: "text",
    reason,
    message: NATIVE_UIA_OFF_MESSAGE,
  };
}

/** Read the Windows UI Automation tree, or say why this host cannot. */
export async function readWindowsDesktop(
  query?: string,
  options: WindowsDesktopOptions = {},
): Promise<Record<string, unknown>> {
  const platform = options.platform ?? process.platform;
  const uiaOn = nativeUiaEnabled(options);
  const probe = desktopAccessibilityPlan(platform);
  // Closed gate on Windows returns before any desktop call, including confirm.
  if (probe.platform === "win32" && !uiaOn) return nativeUiaGatedResult(probe);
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
  const run = options.run ?? runPowerShell;
  const env = options.env ?? process.env;
  try {
    const stdout = await run(READ_SCRIPT, env);
    const nodes = parseWindowsUiDump(stdout);
    const observation = desktopObservation({ ...probe, available: nodes.length > 0 }, nodes);
    const liveProbe = { ...probe, available: nodes.length > 0, reason: observation.reason };
    if (observation.modality === "screenshot") {
      const dir = mkdtempSync(join(tmpdir(), "kitty-desktop-"));
      const shot = join(dir, "screen.png");
      await run(SHOT_SCRIPT, { ...env, KITTY_SHOT: shot }).catch(() => "");
      return {
        ok: false,
        action: "desktop",
        probe: liveProbe,
        nodes,
        modality: "screenshot",
        reason: observation.reason,
        screenshotPath: shot,
      };
    }
    // H4: desktop SoM marks unified with browser-style refs (@dN).
    const marks = desktopMarkBoxes(nodes);
    const placed = placeDesktopMarks(nodes);
    if (query) {
      // H1: prefer pattern invoke over coordinate click.
      const match = nodes.find((n) => n.name === query) ?? nodes.find((n) => n.name.includes(query));
      const pattern = preferredPattern(match?.controlType ?? "Button");
      const script = patternInvokeScript({ name: query, pattern });
      try {
        await run(script, { ...env, KITTY_UIA_NAME: query });
      } catch {
        await run(INVOKE_SCRIPT, { ...env, KITTY_UIA_NAME: query });
      }
      return {
        ok: true,
        action: "desktop",
        probe: liveProbe,
        invoked: query,
        uiaPattern: pattern,
        nodes,
        marks: marks.length,
        desktopMarks: placed.slice(0, 40).map((m) => ({
          ref: m.ref,
          x: m.badgeX,
          y: m.badgeY,
          color: m.color,
        })),
        modality: "text",
        reason: observation.reason,
      };
    }
    return {
      ok: true,
      action: "desktop",
      probe: liveProbe,
      nodes,
      marks: marks.length,
      desktopMarks: placed.slice(0, 40).map((m) => ({
        ref: m.ref,
        x: m.badgeX,
        y: m.badgeY,
        color: m.color,
      })),
      modality: "text",
      reason: observation.reason,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message.split("\n")[0] : String(err);
    const reason = message || "UI Automation failed";
    return {
      ok: false,
      action: "desktop",
      probe: { ...probe, available: false, reason },
      modality: "screenshot",
      reason,
      message: reason,
    };
  }
}
