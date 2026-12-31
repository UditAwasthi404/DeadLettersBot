/**
 * Optional short-line encoding for HostComputer steps.
 * Structured tool calls stay the product path. This parser never runs a shell
 * command and rejects a reply before any effect.
 */

import { HOST_ACTIONS, HOST_BATCH_LIMIT, type HostActionName } from "./host-computer.ts";

export interface HostLineBounds {
  width: number;
  height: number;
}

export type HostLineStep = {
  action: HostActionName;
  [key: string]: string | number | boolean | undefined;
};

export type HostLineParse =
  | { ok: true; kind: "steps"; steps: HostLineStep[] }
  | { ok: true; kind: "ask"; text: string }
  | { ok: true; kind: "done" }
  | { ok: false; error: string };

const REPLY_ACTIONS = new Set(["ask", "done", "open"]);
const SHELL_ACTIONS = new Set(["run"]);
const POINT_KEYS = ["x", "y", "toX", "toY"] as const;
const NUMBER_KEYS = new Set(["x", "y", "toX", "toY", "display", "toDisplay", "mark", "delta", "ms", "maxPages", "count"]);
const BOOLEAN_KEYS = new Set(["submit", "again", "sensitive", "openRow"]);
const STRING_KEYS = new Set([
  "text",
  "key",
  "direction",
  "windowId",
  "target",
  "element",
  "query",
  "continuation",
  "intent",
  "button",
  "expectWindow",
  "expectElement",
  "expectDigest",
  "recordId",
  "typeMode",
  "dragMode",
]);
const ALLOWED_KEYS = new Set([...NUMBER_KEYS, ...BOOLEAN_KEYS, ...STRING_KEYS]);
const KEY_CHORD = /^(?:(?:ctrl|control|alt|shift|win|meta|cmd|command)\+)*(?:[a-z0-9]|f(?:[1-9]|1[0-2])|enter|return|tab|escape|esc|backspace|delete|space|up|down|left|right|home|end|pageup|pagedown|insert)$/i;

export const HOST_LINE_INSTRUCTIONS =
  "Optional short line, one action: click mark=3 element=\"Save\". Quote text. Do not write a shell command.";

function fail(error: string): HostLineParse {
  return { ok: false, error };
}

function canonicalAction(action: string): HostActionName | "ask" | "done" | null {
  if (action === "open") return "launch";
  if (action === "ask" || action === "done") return action;
  if ((HOST_ACTIONS as readonly string[]).includes(action)) return action as HostActionName;
  return null;
}

function quote(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll("\"", "\\\"").replaceAll("\n", "\\n").replaceAll("\t", "\\t")}"`;
}

function readQuoted(source: string, start: number): { value: string; next: number } | null {
  let value = "";
  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];
    if (char === "\"") return { value, next: index + 1 };
    if (char !== "\\") {
      value += char;
      continue;
    }
    const escaped = source[index + 1];
    if (escaped === "n") value += "\n";
    else if (escaped === "t") value += "\t";
    else if (escaped === "\\" || escaped === "\"") value += escaped;
    else return null;
    index += 1;
  }
  return null;
}

function parseFields(source: string): Record<string, string | number | boolean> | string {
  const fields: Record<string, string | number | boolean> = {};
  let index = 0;
  while (index < source.length) {
    while (source[index] === " ") index += 1;
    if (index >= source.length) break;
    const keyStart = index;
    while (index < source.length && source[index] !== "=" && source[index] !== " ") index += 1;
    const key = source.slice(keyStart, index);
    if (!/^[a-z][a-zA-Z0-9]*$/.test(key) || source[index] !== "=") return "malformed key";
    if (!ALLOWED_KEYS.has(key)) return `unknown field ${key}`;
    if (key in fields) return `duplicate field ${key}`;
    index += 1;
    if (source[index] === "\"") {
      const quoted = readQuoted(source, index);
      if (!quoted) return "malformed quoted value";
      fields[key] = quoted.value;
      index = quoted.next;
    } else {
      const valueStart = index;
      while (index < source.length && source[index] !== " ") index += 1;
      const raw = source.slice(valueStart, index);
      if (!raw) return "malformed key";
      if (BOOLEAN_KEYS.has(key)) {
        if (raw !== "true" && raw !== "false") return `invalid ${key}`;
        fields[key] = raw === "true";
      } else if (NUMBER_KEYS.has(key)) {
        if (!/^-?\d+$/.test(raw)) return `invalid ${key}`;
        fields[key] = Number(raw);
      } else {
        fields[key] = raw;
      }
    }
    if (index < source.length && source[index] !== " ") return "mixed prose";
  }
  return fields;
}

function checkStep(action: HostActionName, fields: Record<string, string | number | boolean>, bounds: HostLineBounds): string | null {
  if (!Number.isInteger(bounds.width) || !Number.isInteger(bounds.height) || bounds.width < 1 || bounds.height < 1) {
    return "frame bounds are required";
  }
  for (const key of POINT_KEYS) {
    const value = fields[key];
    if (value === undefined) continue;
    if (typeof value !== "number") return `invalid ${key}`;
    const limit = key === "x" || key === "toX" ? bounds.width : bounds.height;
    if (value < 0 || value >= limit) return "out-of-bounds point";
  }
  if (fields.count !== undefined && fields.count !== 1) return "invalid count";
  if (fields.button !== undefined && fields.button !== "left" && fields.button !== "right") return "unsupported button";
  if (typeof fields.key === "string" && !KEY_CHORD.test(fields.key)) return "malformed key chord";
  if (fields.direction !== undefined && !["up", "down", "left", "right"].includes(String(fields.direction))) {
    return "invalid direction";
  }
  if (typeof fields.ms === "number" && (fields.ms < 100 || fields.ms > 30000)) return "invalid wait";
  if (typeof fields.mark === "number" && (fields.mark < 1 || fields.mark > 120)) return "invalid mark";
  if ((action === "move" || action === "drag") && (fields.x === undefined || fields.y === undefined)) {
    return `${action} needs x and y`;
  }
  if (action === "drag" && (fields.toX === undefined || fields.toY === undefined)) return "drag needs toX and toY";
  if (
    (action === "click" || action === "double_click" || action === "right_click") &&
    fields.mark === undefined &&
    fields.element === undefined &&
    (fields.x === undefined || fields.y === undefined)
  ) {
    return `${action} needs a mark, element, or point`;
  }
  if (action === "type" && typeof fields.text !== "string") return "type needs text";
  if (action === "key" && typeof fields.key !== "string") return "key needs a chord";
  if (action === "launch" && typeof fields.target !== "string") return "open needs a target";
  if (action === "focus" && typeof fields.windowId !== "string") return "focus needs a window";
  return null;
}

/** Encode one structured step. Shell commands are refused. */
export function encodeHostLine(step: Record<string, unknown>): string | null {
  const action = typeof step.action === "string" ? step.action : "";
  if (!action || SHELL_ACTIONS.has(action) || action === "batch") return null;
  const canonical = canonicalAction(action);
  if (!canonical || canonical === "ask" || canonical === "done") return null;
  const parts = [action === "launch" ? "open" : action];
  for (const [key, value] of Object.entries(step)) {
    if (key === "action" || value === undefined || value === null || value === "") continue;
    if (!ALLOWED_KEYS.has(key)) return null;
    if (typeof value === "string") parts.push(`${key}=${quote(value)}`);
    else if (typeof value === "number" && Number.isInteger(value)) parts.push(`${key}=${value}`);
    else if (typeof value === "boolean") parts.push(`${key}=${value ? "true" : "false"}`);
    else return null;
  }
  return parts.join(" ");
}

/** Parse a short-line reply. Mixed prose, shell text, and bad points fail closed. */
export function parseHostLines(raw: string, bounds: HostLineBounds): HostLineParse {
  const lines = raw.replaceAll("\r\n", "\n").split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  if (lines.length === 0) return fail("empty reply");
  if (lines.some((line) => line.includes("{") || line.includes("}"))) return fail("mixed prose");
  if (lines.length > HOST_BATCH_LIMIT) return fail("too many actions");

  const steps: HostLineStep[] = [];
  for (const line of lines) {
    const space = line.indexOf(" ");
    const actionToken = space < 0 ? line : line.slice(0, space);
    if (SHELL_ACTIONS.has(actionToken)) return fail("short lines do not run shell commands");
    const canonical = canonicalAction(actionToken);
    if (!canonical) return fail("unknown action");
    const fields = parseFields(space < 0 ? "" : line.slice(space + 1));
    if (typeof fields === "string") return fail(fields);
    if (canonical === "ask" || canonical === "done") {
      if (lines.length !== 1) return fail("ask and done cannot share a reply with input");
      if (canonical === "done") {
        if (Object.keys(fields).length) return fail("unknown field");
        return { ok: true, kind: "done" };
      }
      if (typeof fields.text !== "string" || !fields.text.trim() || Object.keys(fields).some((key) => key !== "text")) {
        return fail("ask needs text");
      }
      return { ok: true, kind: "ask", text: fields.text };
    }
    const problem = checkStep(canonical, fields, bounds);
    if (problem) return fail(problem);
    const { count: _count, ...rest } = fields;
    steps.push({ action: canonical, ...rest });
  }
  return { ok: true, kind: "steps", steps };
}

/** Size comparison only. Both encodings must describe the same step. */
export function compareHostLineEncoding(
  step: Record<string, unknown>,
  bounds: HostLineBounds,
): { jsonChars: number; lineChars: number; same: boolean } {
  const line = encodeHostLine(step);
  const parsed = line ? parseHostLines(line, bounds) : null;
  const same =
    parsed?.ok === true &&
    parsed.kind === "steps" &&
    parsed.steps.length === 1 &&
    parsed.steps[0]?.action === (step.action === "launch" ? "launch" : step.action);
  return {
    jsonChars: JSON.stringify(step).length,
    lineChars: line?.length ?? 0,
    same: Boolean(same),
  };
}

export function shortLineActionKnown(action: string): boolean {
  return REPLY_ACTIONS.has(action) || (HOST_ACTIONS as readonly string[]).includes(action);
}
