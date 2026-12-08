/**
 * H1 — Prefer UIA Invoke/Value/Selection/ExpandCollapse/Scroll patterns over clicks.
 * H4 — Paint UIA SoM marks on desktop screenshots (unify with browser @eN → @dN).
 * H2 — App adapters stub: Excel/Outlook COM or CLI where cheap; else GUI.
 */

import type { UiNode } from "./windows-desktop.ts";
import type { MarkBox } from "./harness-session.ts";
import { placeMarksNonOverlapping, colorForRole } from "./mark-placement.ts";

export type UiaPattern =
  | "Invoke"
  | "Value"
  | "Selection"
  | "ExpandCollapse"
  | "Scroll"
  | "LegacyIAccessible";

/** Map control types to preferred patterns (H1). */
export function preferredPattern(controlType: string): UiaPattern {
  const t = controlType.toLowerCase();
  if (t.includes("edit") || t.includes("document")) return "Value";
  if (t.includes("combobox") || t.includes("list") || t.includes("tab")) return "Selection";
  if (t.includes("tree") || t.includes("menu")) return "ExpandCollapse";
  if (t.includes("pane") || t.includes("scroll")) return "Scroll";
  if (t.includes("button") || t.includes("hyperlink") || t.includes("menuitem")) return "Invoke";
  return "Invoke";
}

/** PowerShell snippet that tries patterns in order before mouse click. */
export function patternInvokeScript(opts: {
  name: string;
  pattern: UiaPattern;
  value?: string;
}): string {
  const want = opts.name.replace(/"/g, '`"');
  const value = (opts.value ?? "").replace(/"/g, '`"');
  return `
Add-Type -AssemblyName UIAutomationClient
$want = "${want}"
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $want)
$el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if (-not $el) { Write-Error "not found"; exit 3 }
$patternName = "${opts.pattern}"
try {
  if ($patternName -eq "Value") {
    $p = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $p.SetValue("${value}")
    Write-Output "value"
    exit 0
  }
  if ($patternName -eq "ExpandCollapse") {
    $p = $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern)
    $p.Expand()
    Write-Output "expand"
    exit 0
  }
  if ($patternName -eq "Selection") {
    $p = $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
    $p.Select()
    Write-Output "select"
    exit 0
  }
  if ($patternName -eq "Scroll") {
    $p = $el.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
    $p.Scroll([System.Windows.Automation.ScrollAmount]::SmallIncrement, [System.Windows.Automation.ScrollAmount]::NoAmount)
    Write-Output "scroll"
    exit 0
  }
  $inv = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $inv.Invoke()
  Write-Output "invoked"
} catch {
  Write-Error $_.Exception.Message
  exit 4
}
`;
}

/** H4 — desktop marks as @dN from UIA boxes. */
export function desktopMarkBoxes(nodes: readonly UiNode[]): MarkBox[] {
  const out: MarkBox[] = [];
  let i = 0;
  for (const node of nodes) {
    if (out.length >= 40) break;
    if (node.x == null || node.y == null || node.width == null || node.height == null) continue;
    if (node.width < 2 || node.height < 2) continue;
    i += 1;
    const role = controlTypeToRole(node.controlType);
    out.push({
      ref: `@d${i}`,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      role,
    });
  }
  return out;
}

export function placeDesktopMarks(
  nodes: readonly UiNode[],
  viewport = { width: 1920, height: 1080 },
) {
  return placeMarksNonOverlapping(
    desktopMarkBoxes(nodes).map((m) => ({
      ...m,
      role: m.role,
    })),
    viewport,
  );
}

function controlTypeToRole(controlType: string): string {
  const t = controlType.toLowerCase();
  if (t.includes("button")) return "button";
  if (t.includes("hyperlink")) return "link";
  if (t.includes("edit")) return "textbox";
  if (t.includes("checkbox")) return "checkbox";
  if (t.includes("combobox")) return "combobox";
  if (t.includes("menu")) return "menuitem";
  return "button";
}

export type AppAdapterKind = "excel" | "outlook" | "gui";

/** H2 — stub: prefer COM/CLI when cheap; else GUI. */
export function pickAppAdapter(app: string): {
  kind: AppAdapterKind;
  command?: string;
  note: string;
} {
  const name = app.trim().toLowerCase();
  if (name.includes("excel") || name.endsWith(".xlsx")) {
    return {
      kind: "excel",
      command: "excel-com-stub",
      note: "Prefer Excel COM/CLI for cell read/write; fall back to GUI UIA.",
    };
  }
  if (name.includes("outlook") || name.includes("mail")) {
    return {
      kind: "outlook",
      command: "outlook-com-stub",
      note: "Prefer Outlook COM for send/read; fall back to GUI UIA.",
    };
  }
  return { kind: "gui", note: "No cheap adapter; use UIA patterns / GUI." };
}

export { colorForRole };
