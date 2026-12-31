/**
 * One view of the current screen for HostComputer and Computer results.
 * Skill replay and reconnect checks read the same shape.
 */

import { finishProbeIsFresh, hostResultInterruption, isHostReadAction } from "./decision-shadow.ts";

export type ControlSurface = "host" | "vm";
export type Args = Record<string, unknown>;

export interface ControlTarget {
  name: string;
  role?: string;
  mark?: number;
  ref?: string;
  value?: string;
  states?: string;
}

export interface ControlObservation {
  id: string;
  surface: ControlSurface;
  revision: number;
  window: string;
  url: string;
  text: string;
  controls: ControlTarget[];
  /** False when only a diff or a partial read is available. */
  complete: boolean;
  image: boolean;
}

export function asRecord(value: unknown): Args | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Args) : null;
}

export function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function squash(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

export function contains(haystack: string, needle: string): boolean {
  const wanted = squash(needle);
  return wanted.length > 0 && squash(haystack).includes(wanted);
}

export function countOf(haystack: string, needle: string): number {
  const wanted = squash(needle);
  if (!wanted) return 0;
  return squash(haystack).split(wanted).length - 1;
}

const VM_TOOLS: Record<string, string> = {
  BrowserNavigate: "navigate",
  BrowserClick: "click",
  BrowserType: "type",
  BrowserScreenshot: "screenshot",
  BrowserExtractContent: "extract",
  BrowserScroll: "scroll",
  BrowserWaitForElement: "wait_for",
  BrowserEvaluate: "evaluate",
};

export function controlSurfaceOf(tool: string): ControlSurface | null {
  if (tool === "HostComputer") return "host";
  if (tool === "Computer" || tool in VM_TOOLS) return "vm";
  return null;
}

const ALIASES: Record<string, string> = {
  goto: "navigate",
  go_to: "navigate",
  open: "navigate",
  open_url: "navigate",
  visit: "navigate",
  press: "key",
  press_key: "key",
  keypress: "key",
  type_text: "type",
  doubleclick: "double_click",
  dblclick: "double_click",
  rightclick: "right_click",
  context_click: "right_click",
};

export function controlAction(tool: string, args: Args): string {
  const mapped = VM_TOOLS[tool];
  if (mapped) return mapped;
  const raw = str(args.action).trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return tool === "HostComputer" ? "screenshot" : "";
  return ALIASES[raw] ?? raw;
}

const VM_READS = new Set([
  "plan",
  "snapshot",
  "look",
  "screenshot",
  "zoom",
  "find",
  "read",
  "wait",
  "wait_for",
  "form_model",
  "extract",
  "reader",
  "read_pdf",
  "marks",
  "tabs",
]);

export function isControlRead(tool: string, args: Args): boolean {
  if (tool === "HostComputer") return isHostReadAction(args);
  if (Array.isArray(args.actions) && args.actions.length) {
    return args.actions.every((step) => VM_READS.has(controlAction("Computer", asRecord(step) ?? {})));
  }
  return VM_READS.has(controlAction(tool, args));
}

export function isControlInspection(tool: string, args: Args): boolean {
  if (Array.isArray(args.actions) && args.actions.length) return false;
  const action = controlAction(tool, args);
  if (tool === "HostComputer") return action === "screenshot" || action === "elements";
  if (tool === "Computer") return action === "snapshot" || action === "look" || action === "screenshot";
  return tool === "BrowserScreenshot";
}

export function inspectionCall(surface: ControlSurface): { name: string; args: Args } {
  return surface === "host"
    ? { name: "HostComputer", args: { action: "screenshot" } }
    : { name: "Computer", args: { action: "snapshot" } };
}

const OUTLINE_LINE =
  /^\s*(@(?:s[a-z0-9]+:)?[evd]\d+)\s+([\w-]+)(?:\s+"((?:[^"\\]|\\.)*)")?(?:\s+=\s+"((?:[^"\\]|\\.)*)")?(?:\s+\[([^\]]*)\])?/i;

export function parseOutlineControls(outline: string): ControlTarget[] {
  const controls: ControlTarget[] = [];
  for (const line of outline.split("\n")) {
    const match = OUTLINE_LINE.exec(line);
    if (!match?.[1]) continue;
    controls.push({
      ref: match[1],
      role: match[2] ?? "",
      name: match[3] ?? "",
      ...(match[4] !== undefined ? { value: match[4] } : {}),
      ...(match[5] ? { states: match[5] } : {}),
    });
  }
  return controls;
}

function listControls(items: unknown, surface: ControlSurface): ControlTarget[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    const row = asRecord(item);
    if (!row) return [];
    const name = str(row.name) || str(row.label) || str(row.text);
    const ref = str(row.ref);
    const mark = surface === "host" && typeof row.id === "number" ? row.id : undefined;
    if (!name && !ref && mark === undefined) return [];
    return [
      {
        name,
        ...(str(row.role) ? { role: str(row.role) } : {}),
        ...(mark !== undefined ? { mark } : {}),
        ...(ref ? { ref } : {}),
        ...(typeof row.value === "string" ? { value: row.value } : {}),
      },
    ];
  });
}

function hasImage(row: Args, imagePresent: boolean): boolean {
  return imagePresent || Boolean(str(asRecord(row.image)?.data));
}

/** Read the observation carried by a result, or null when the result has none. */
export function controlObservation(
  tool: string,
  result: unknown,
  input: { revision: number; fallbackId: string; imagePresent?: boolean; previous?: ControlObservation | null },
): ControlObservation | null {
  const surface = controlSurfaceOf(tool);
  const row = asRecord(result);
  if (!surface || !row) return null;
  if (row.ok === false || row.refused === true || row.stale === true || row.lostAck === true) return null;
  if (str(row.error).trim()) return null;
  const image = hasImage(row, input.imagePresent === true);
  const previous = input.previous?.surface === surface ? input.previous : null;

  if (surface === "host") {
    if (hostResultInterruption(row)) return null;
    const marks = listControls(row.marks, "host");
    const elements = listControls(row.elements, "host").map(({ mark: _mark, ...rest }) => rest);
    const screen = str(row.screenText);
    const draft = typeof row.draftText === "string" ? row.draftText : null;
    // The desktop repeats its last observation on calls that did not capture.
    if (!marks.length && !elements.length && !screen.trim() && !image) return null;
    if (!finishProbeIsFresh({ ...row, ok: true }, image)) return null;
    const observation = asRecord(row.observation);
    const id = str(row.observationId) || str(observation?.observationId) || input.fallbackId;
    if (previous && id === previous.id && !marks.length && !screen.trim() && !image) return null;
    const controls = marks.length ? marks : elements;
    const text = [screen, draft ?? "", ...controls.map((control) => control.name)].filter(Boolean).join("\n");
    return {
      id,
      surface,
      revision: input.revision,
      window: str(row.frontWindow) || str(asRecord(observation?.window)?.title),
      url: str(row.url),
      text,
      controls,
      complete: marks.length > 0 || elements.length > 0,
      image,
    };
  }

  const outline = str(row.outline);
  const elements = listControls(row.elements, "vm");
  const body = str(row.text) || str(row.content);
  const partialRead = row.action === "find" || row.action === "read";
  if (!outline.trim() && !elements.length && !image && !(partialRead && body.trim())) return null;
  const diffOnly = row.outlineMode === "diff" || outline.startsWith("[ax-diff");
  const controls = outline && !diffOnly ? parseOutlineControls(outline) : [];
  const all = controls.length ? controls : diffOnly ? [] : elements;
  const url = str(row.url) || previous?.url || "";
  const cleaned = outline.replace(/^\[text\] snapshot[^\n]*\n?/, "");
  const text = [cleaned, body, ...all.map((control) => `${control.name} ${control.value ?? ""}`)]
    .filter(Boolean)
    .join("\n");
  const snapshot = str(row.snapshotId);
  return {
    id: snapshot ? `${snapshot}:${input.fallbackId}` : input.fallbackId,
    surface,
    revision: input.revision,
    window: str(row.title) || previous?.window || "",
    url,
    text,
    controls: all,
    complete: !diffOnly && !partialRead && (Boolean(outline.trim()) || elements.length > 0),
    image,
  };
}

export function sameObservationContent(left: ControlObservation, right: ControlObservation): boolean {
  const shape = (view: ControlObservation) =>
    squash(
      `${view.window}\n${view.url}\n${view.text.replace(/@(?:s[a-z0-9]+:)?[evd]\d+\s*/gi, "")}\n${view.controls
        .map((control) => `${control.role ?? ""}:${control.name}:${control.value ?? ""}:${control.states ?? ""}`)
        .join("|")}`,
    );
  return shape(left) === shape(right);
}

export function hostOf(url: string): string {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function sameSite(left: string, right: string): boolean {
  const a = hostOf(left);
  const b = hostOf(right);
  if (!a || !b) return true;
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/** The application part of a window title, e.g. "Draft - Notepad" gives "notepad". */
export function appOf(window: string): string {
  const parts = window.split(/\s+[-–—|]\s+/).map((part) => part.trim()).filter(Boolean);
  return squash(parts[parts.length - 1] ?? "");
}

export function sameWindow(left: string, right: string): boolean {
  const clean = (value: string) => squash(value.replace(/^\*+|\*+$/g, ""));
  return clean(left) === clean(right);
}
