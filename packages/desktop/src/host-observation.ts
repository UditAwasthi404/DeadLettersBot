import type { HostDisplay, HostFrame, HostStep } from "./host-computer";

/**
 * Observation identity for host captures.
 * Nothing here touches Electron, so the capture harness can bind the same helpers.
 */

export interface HostObservationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HostObservationBlock {
  id: string;
  text: string;
  source: "dom" | "a11y" | "uia" | "ocr" | "vision";
  bounds: HostObservationRect;
  readingOrder: number;
  relation?: string;
  uncertainty?: number;
}

/** A structured reading block, in the shape host-reading produces. */
export interface HostObservationReadBlock {
  id: string;
  text: string;
  source: HostObservationBlock["source"];
  bounds: { left: number; top: number; w: number; h: number };
  readingOrder: number;
  relation?: string;
  uncertainty?: number;
}

export interface HostObservationControl {
  id: string;
  role: string;
  name: string;
  bounds?: HostObservationRect;
}

export interface HostObservationCoverage {
  status: "visible" | "partially_read" | "unreadable";
  detail?: string;
  continuation?: string;
}

export interface HostObservationRecord {
  version: 2;
  observationId: string;
  runId: string;
  surface: "host";
  machine: { kind: "machine"; id: string };
  display: { id: string; scaleFactor: number };
  window: { id: string; title: string; app?: string } | null;
  document: { kind: "tab" | "document"; id: string; title?: string } | null;
  captureId: string;
  capturedAt: number;
  geometry: {
    bounds: HostObservationRect;
    captureWidth: number;
    captureHeight: number;
    scaleX: number;
    scaleY: number;
  };
  focusedControl: HostObservationControl | null;
  redactedBlocks: HostObservationBlock[];
  coverage: HostObservationCoverage;
  sensitivity: {
    level: "none" | "redacted" | "withheld";
    reasons: Array<"password">;
    maskVersion: string;
  };
}

/** Keeps structured blocks well inside the transport limit. */
const MAX_BLOCKS = 300;
const MAX_BLOCK_CHARS = 16_000;
const BLOCK_SOURCES = new Set(["dom", "a11y", "uia", "ocr", "vision"]);

export function hostObservationId(input: {
  runId: string;
  captureGeneration: number;
  displayId: string | number;
  frontWindow: string;
}): string {
  const run = input.runId.trim() || "host";
  const window = input.frontWindow.trim() || "none";
  return `${run}:${input.captureGeneration}:${String(input.displayId)}:${hashLabel(window)}`;
}

export function foregroundChanged(started: string, current: string): boolean {
  const before = started.trim();
  const after = current.trim();
  if (!before || !after) return false;
  return before !== after;
}

export function discardLatePerception<T extends { marks: unknown[] }>(
  perception: T,
  startedFront: string,
  currentFront: string,
): T | { marks: []; discarded: true } {
  if (!foregroundChanged(startedFront, currentFront)) return perception;
  return { marks: [], discarded: true };
}

export function markBelongsToObservation(
  markObservationId: string | undefined,
  currentObservationId: string | undefined,
  requestedObservationId?: string,
): boolean {
  if (!currentObservationId || markObservationId !== currentObservationId) return false;
  if (requestedObservationId && requestedObservationId !== currentObservationId) return false;
  return true;
}

/** Commands and window discovery can start a run without reading the desktop. */
export function usesHostInput(step: HostStep): boolean {
  return ["click", "double_click", "right_click", "move", "drag", "scroll", "type", "key",
    "read_document"].includes(step.action);
}

/** A mark and a bare coordinate must be bound to the same screen the user saw. */
export function hostInputMismatch(input: {
  steps: readonly HostStep[];
  runId: string;
  observationId?: string;
  protocolVersion?: number;
  taskRevision?: number;
  observedRevision?: number;
  observation: HostObservationRecord | null;
  markObservationId?: string;
  frame: HostFrame | null;
  displays: readonly HostDisplay[];
  frontWindow?: string;
  /** Current foreground token. Compared whenever it is supplied. */
  windowToken?: string;
  /** Current document token. An empty string means none could be confirmed. */
  documentToken?: string;
  /** Document token bound at capture, when the observation holds a derived id. */
  observedDocumentToken?: string;
  epoch?: number;
  observedEpoch?: number;
  cropped?: boolean;
}): string | null {
  const targets = input.steps.filter(usesHostInput);
  if (!targets.length) return null;
  const { frame, observation, observationId } = input;
  if (!observation || !frame || observation.runId !== input.runId ||
      observation.sensitivity.level === "withheld") return "No usable observation for this run.";
  if (((input.protocolVersion ?? 1) >= 2 || observationId !== undefined) &&
      observationId !== observation.observationId) return "The screen observation expired.";
  if (input.taskRevision !== input.observedRevision) return "The task changed after capture.";
  if (input.epoch !== undefined && input.epoch !== input.observedEpoch) {
    return "Control of this PC changed after capture.";
  }
  if (targets.some(step => step.mark !== undefined) &&
      !markBelongsToObservation(input.markObservationId, observation.observationId, observationId)) {
    return "The numbered mark belongs to a different screenshot.";
  }
  if (input.frontWindow !== undefined &&
      (!input.frontWindow.trim() || input.frontWindow.trim() !== observation.window?.title.trim())) {
    return "The foreground window changed or could not be confirmed.";
  }
  if (input.windowToken !== undefined &&
      (!input.windowToken || input.windowToken !== observation.window?.id)) {
    return "The foreground window changed or could not be confirmed.";
  }
  if (input.documentToken !== undefined) {
    const expected = input.observedDocumentToken ?? observation.document?.id ?? "";
    if (input.documentToken !== expected) {
      return "The active tab or document changed after capture.";
    }
  }
  const display = input.displays.find(item => item.id === frame.displayId);
  if (!display || display.id !== observation.display.id || display.index !== frame.displayIndex ||
      display.scaleFactor !== frame.scaleFactor || display.physicalX !== frame.physicalX ||
      display.physicalY !== frame.physicalY || display.dipX !== frame.dipX ||
      display.dipY !== frame.dipY || display.dipWidth !== frame.dipWidth ||
      display.dipHeight !== frame.dipHeight ||
      targets.some(step => step.display !== undefined && step.display !== display.index)) {
    return "Display or scaling changed after capture.";
  }
  if (input.cropped && targets.some(step =>
      step.mark === undefined && !step.element &&
      (step.action === "drag" || step.x !== undefined || step.y !== undefined))) {
    return "Only part of the screen was read, so coordinates cannot be used.";
  }
  return null;
}

function filled(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function validRect(rect: HostObservationRect | undefined): rect is HostObservationRect {
  return !!rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
    rect.width >= 0 && rect.height >= 0;
}

function structuredBlocks(input: readonly HostObservationReadBlock[]) {
  const blocks: HostObservationBlock[] = [];
  const seen = new Set<string>(["screen-text"]);
  let chars = 0;
  let dropped = false;
  const ordered = [...input].sort((a, b) => (a.readingOrder || 0) - (b.readingOrder || 0));
  for (const block of ordered) {
    const b = block.bounds;
    const bounds = b ? { x: b.left, y: b.top, width: b.w, height: b.h } : undefined;
    if (!filled(block.text)) continue;
    if (!validRect(bounds) || !BLOCK_SOURCES.has(block.source)) {
      dropped = true;
      continue;
    }
    if (blocks.length >= MAX_BLOCKS || (blocks.length && chars + block.text.length > MAX_BLOCK_CHARS)) {
      dropped = true;
      break;
    }
    const text = block.text.slice(0, MAX_BLOCK_CHARS);
    if (text.length < block.text.length) dropped = true;
    chars += text.length;
    let id = filled(block.id) ? block.id : `block-${blocks.length}`;
    while (seen.has(id)) id = `${id}-${blocks.length}`;
    seen.add(id);
    blocks.push({
      id,
      text,
      source: block.source,
      bounds,
      readingOrder: blocks.length,
      ...(filled(block.relation) ? { relation: block.relation } : {}),
      ...(typeof block.uncertainty === "number" && Number.isFinite(block.uncertainty) &&
      block.uncertainty >= 0
        ? { uncertainty: block.uncertainty }
        : {}),
    });
  }
  return { blocks, dropped };
}

export function buildHostObservation(input: {
  observationId: string;
  runId: string;
  machineId: string;
  displayId: string | number;
  scaleFactor: number;
  frontWindow: string;
  windowToken?: string;
  app?: string;
  documentToken?: string;
  documentKind?: "tab" | "document";
  focusedControl?: HostObservationControl | null;
  /** Ordered reading blocks. They replace the ranked mark blocks. */
  blocks?: readonly HostObservationReadBlock[];
  coverage?: Partial<HostObservationCoverage>;
  captureId: string;
  capturedAt: number;
  width: number;
  height: number;
  bounds: HostObservationRect;
  scaleX: number;
  scaleY: number;
  screenText?: string;
  marks?: Array<{
    id: number;
    name: string;
    role?: string;
    left: number;
    top: number;
    w: number;
    h: number;
  }>;
  maskVersion: string | number;
  masked?: boolean;
  withheld?: boolean;
}): HostObservationRecord {
  let blocks: HostObservationBlock[] = [];
  let dropped = false;
  if (!input.withheld) {
    if (input.blocks?.length) {
      ({ blocks, dropped } = structuredBlocks(input.blocks));
    }
    if (!blocks.length) {
      for (const mark of input.marks ?? []) {
        if (!mark.name || mark.name === "icon") continue;
        blocks.push({
          id: `mark-${mark.id}`,
          text: mark.name,
          source: mark.role ? "uia" : "ocr",
          bounds: { x: mark.left, y: mark.top, width: mark.w, height: mark.h },
          readingOrder: blocks.length,
        });
      }
    }
    // Consumers that group blocks by row skip this summary block by id.
    if (input.screenText) {
      blocks.push({
        id: "screen-text",
        text: input.screenText.slice(0, 3_600),
        source: "ocr",
        bounds: { x: 0, y: 0, width: input.width, height: input.height },
        readingOrder: blocks.length,
      });
    }
  }
  let coverage: HostObservationCoverage = {
    status: input.withheld ? "unreadable" : input.screenText ? "visible" : "partially_read",
  };
  if (!input.withheld) {
    const given = input.coverage;
    if (given) {
      coverage = {
        status: given.status ?? coverage.status,
        ...(filled(given.detail) ? { detail: given.detail.slice(0, 200) } : {}),
        ...(filled(given.continuation) ? { continuation: given.continuation } : {}),
      };
    }
    if (dropped && coverage.status === "visible") {
      coverage = { ...coverage, status: "partially_read", detail: coverage.detail ?? "blocks_limited" };
    }
  }
  const focus = input.withheld ? null : input.focusedControl;
  const focusedControl: HostObservationControl | null =
    focus && filled(focus.id) && filled(focus.role)
      ? {
          id: focus.id,
          role: focus.role,
          name: typeof focus.name === "string" ? focus.name : "",
          ...(validRect(focus.bounds) ? { bounds: { ...focus.bounds } } : {}),
        }
      : null;
  const windowToken = filled(input.windowToken) ? input.windowToken : "";
  const documentToken = filled(input.documentToken) ? input.documentToken : "";
  const windowId = windowToken || hashLabel(input.frontWindow);
  const documentId =
    documentToken ||
    (windowToken ? hashLabel(`${windowToken}\n${input.frontWindow}`) : hashLabel(input.frontWindow));
  return {
    version: 2,
    observationId: input.observationId,
    runId: input.runId.trim() || "host",
    surface: "host",
    machine: { kind: "machine", id: input.machineId.trim() || "local" },
    display: { id: String(input.displayId), scaleFactor: input.scaleFactor || 1 },
    window: input.frontWindow || windowToken
      ? { id: windowId, title: input.frontWindow, ...(filled(input.app) ? { app: input.app } : {}) }
      : null,
    document: input.frontWindow || documentToken
      ? { kind: input.documentKind ?? "document", id: documentId, title: input.frontWindow }
      : null,
    captureId: input.captureId,
    capturedAt: input.capturedAt,
    geometry: {
      bounds: input.bounds,
      captureWidth: input.width,
      captureHeight: input.height,
      scaleX: input.scaleX || 1,
      scaleY: input.scaleY || 1,
    },
    focusedControl,
    redactedBlocks: blocks,
    coverage,
    sensitivity: {
      level: input.withheld ? "withheld" : input.masked ? "redacted" : "none",
      reasons: input.masked || input.withheld ? ["password"] : [],
      maskVersion: String(input.maskVersion),
    },
  };
}

function hashLabel(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}
