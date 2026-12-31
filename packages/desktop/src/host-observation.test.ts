import { describe, expect, test } from "bun:test";
import {
  buildHostObservation,
  discardLatePerception,
  foregroundChanged,
  hostInputMismatch,
  hostObservationId,
  markBelongsToObservation,
} from "./host-observation.ts";
import { parseObservation } from "../../shared/src/types/decision-api.ts";
import type { HostDisplay, HostFrame } from "./host-computer.ts";

describe("host observation identity", () => {
  test("binds capture, window and display into one observation id", () => {
    const id = hostObservationId({
      runId: "run-1",
      captureGeneration: 4,
      displayId: "1",
      frontWindow: "Invoices - Microsoft Edge",
    });
    expect(id.startsWith("run-1:4:1:")).toBe(true);
    expect(
      hostObservationId({
        runId: "run-1",
        captureGeneration: 4,
        displayId: "1",
        frontWindow: "Archive - Microsoft Edge",
      }),
    ).not.toBe(id);
  });

  test("discards late OCR when the foreground window changed", () => {
    expect(foregroundChanged("Invoices", "Archive")).toBe(true);
    expect(foregroundChanged("Invoices", "Invoices")).toBe(false);
    const kept = discardLatePerception(
      { marks: [1], screenText: "INV-084" },
      "Invoices",
      "Invoices",
    );
    expect(kept).toEqual({ marks: [1], screenText: "INV-084" });
    expect(
      discardLatePerception({ marks: [1], screenText: "INV-084" }, "Invoices", "Archive"),
    ).toEqual({
      marks: [],
      discarded: true,
    });
  });

  test("a numbered mark is valid only for the observation that produced it", () => {
    expect(markBelongsToObservation("obs-1", "obs-1")).toBe(true);
    expect(markBelongsToObservation("obs-1", "obs-2")).toBe(false);
    expect(markBelongsToObservation("obs-1", "obs-1", "obs-2")).toBe(false);
  });

  test("builds a parseable host observation with redacted blocks", () => {
    const observation = buildHostObservation({
      observationId: "run-1:1:1:abcd",
      runId: "run-1",
      machineId: "pc-1",
      displayId: "1",
      scaleFactor: 1.25,
      frontWindow: "Invoices - Microsoft Edge",
      captureId: "4",
      capturedAt: 1_700_000_000_000,
      width: 1280,
      height: 720,
      bounds: { x: 0, y: 0, width: 1536, height: 864 },
      scaleX: 1280 / 1536,
      scaleY: 720 / 864,
      screenText: "INV-085 $7",
      marks: [{ id: 1, name: "View", role: "Button", left: 10, top: 20, w: 40, h: 16 }],
      maskVersion: 1,
      masked: true,
    });
    expect(observation.observationId).toBe("run-1:1:1:abcd");
    expect(observation.redactedBlocks.some((block) => block.text.includes("INV-085"))).toBe(true);
    expect(observation.sensitivity.level).toBe("redacted");
  });
});

const display: HostDisplay = {
  id: "1",
  index: 0,
  primary: true,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1.25,
  physicalX: 0,
  physicalY: 0,
};

const frame: HostFrame = {
  displayId: "1",
  displayIndex: 0,
  imageWidth: 1280,
  imageHeight: 720,
  dipX: 0,
  dipY: 0,
  dipWidth: 1280,
  dipHeight: 720,
  scaleFactor: 1.25,
  physicalX: 0,
  physicalY: 0,
};

describe("window token identity", () => {
  test("identical titles with different tokens are not the same window", () => {
    const observation = buildHostObservation({
      observationId: "run-1:1:1:tok-a",
      runId: "run-1",
      machineId: "pc-1",
      displayId: "1",
      scaleFactor: 1.25,
      frontWindow: "Notes",
      windowToken: "tok-a",
      captureId: "1",
      capturedAt: 1,
      width: 1280,
      height: 720,
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
      scaleX: 1,
      scaleY: 1,
      maskVersion: 1,
    });
    expect(observation.window?.id).toBe("tok-a");
    expect(
      hostInputMismatch({
        steps: [{ action: "click", x: 10, y: 10 }],
        runId: "run-1",
        observation,
        observationId: observation.observationId,
        protocolVersion: 2,
        taskRevision: 1,
        observedRevision: 1,
        frame,
        displays: [display],
        frontWindow: "Notes",
        windowToken: "tok-b",
      }),
    ).toMatch(/window/i);
  });
});

describe("structured observations and bindings", () => {
  const base = {
    observationId: "run-1:2:1:abcd",
    runId: "run-1",
    machineId: "pc-1",
    displayId: "1",
    scaleFactor: 1.25,
    frontWindow: "Invoices - Microsoft Edge",
    captureId: "2",
    capturedAt: 10,
    width: 1280,
    height: 720,
    bounds: { x: 0, y: 0, width: 1280, height: 720 },
    scaleX: 1,
    scaleY: 1,
    maskVersion: 2,
  };
  const check = (observation: ReturnType<typeof buildHostObservation>, extra = {}) =>
    hostInputMismatch({
      steps: [{ action: "click", x: 10, y: 10 }],
      runId: "run-1",
      observation,
      observationId: observation.observationId,
      protocolVersion: 2,
      taskRevision: 1,
      observedRevision: 1,
      frame,
      displays: [display],
      frontWindow: base.frontWindow,
      ...extra,
    });

  test("legacy output is unchanged without structured blocks", () => {
    const observation = buildHostObservation({
      ...base,
      screenText: "hello",
      marks: [{ id: 1, name: "View", role: "Button", left: 1, top: 2, w: 30, h: 10 }],
    });
    expect(observation.redactedBlocks.map((b) => b.id)).toEqual(["mark-1", "screen-text"]);
    expect(observation.coverage).toEqual({ status: "visible" });
    expect(observation.focusedControl).toBeNull();
    expect(observation.document?.kind).toBe("document");
    expect(observation.document?.id).toBe(observation.window?.id as string);
  });

  test("carries tokens, focus, ordered blocks and coverage through parseObservation", () => {
    const observation = buildHostObservation({
      ...base,
      windowToken: "win-a",
      documentToken: "doc-a",
      documentKind: "tab",
      focusedControl: {
        id: "mark-3",
        role: "Edit",
        name: "Search",
        bounds: { x: 5, y: 6, width: 100, height: 20 },
      },
      screenText: "INV-1 | $5",
      marks: [{ id: 1, name: "View", role: "Button", left: 1, top: 2, w: 30, h: 10 }],
      blocks: [
        { id: "b1", text: "$5", source: "ocr", bounds: { left: 100, top: 40, w: 30, h: 12 }, readingOrder: 1, uncertainty: 0.4 },
        { id: "b0", text: "INV-1", source: "dom", bounds: { left: 10, top: 40, w: 50, h: 12 }, readingOrder: 0, relation: "cell:0:0" },
      ],
      coverage: { status: "partially_read", detail: "paged", continuation: "txt-1-1" },
    });
    expect(observation.window?.id).toBe("win-a");
    expect(observation.document).toMatchObject({ kind: "tab", id: "doc-a" });
    expect(observation.focusedControl?.name).toBe("Search");
    expect(observation.redactedBlocks.slice(0, 2)).toEqual([
      { id: "b0", text: "INV-1", source: "dom", bounds: { x: 10, y: 40, width: 50, height: 12 }, readingOrder: 0, relation: "cell:0:0" },
      { id: "b1", text: "$5", source: "ocr", bounds: { x: 100, y: 40, width: 30, height: 12 }, readingOrder: 1, uncertainty: 0.4 },
    ]);
    expect(observation.redactedBlocks.some((b) => b.id === "mark-1")).toBe(false);
    expect(observation.coverage).toEqual({ status: "partially_read", detail: "paged", continuation: "txt-1-1" });
    const parsed = parseObservation(observation);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value).toEqual(observation as any);
  });

  test("sanitizes malformed blocks and focus", () => {
    const observation = buildHostObservation({
      ...base,
      focusedControl: { id: "", role: "", name: "x" },
      blocks: [
        { id: "", text: "a", source: "uia", bounds: { left: 0, top: 0, w: 10, h: 10 }, readingOrder: 0, relation: " " },
        { id: "screen-text", text: "b", source: "uia", bounds: { left: 0, top: 20, w: 10, h: 10 }, readingOrder: 1 },
        { id: "bad", text: "c", source: "uia", bounds: { left: Number.NaN, top: 0, w: -1, h: 10 }, readingOrder: 2 },
      ],
      coverage: { status: "visible", continuation: "" },
    });
    expect(parseObservation(observation).ok).toBe(true);
    expect(observation.redactedBlocks.map((b) => b.text)).toEqual(["a", "b"]);
    expect(observation.redactedBlocks.some((b) => b.id === "screen-text")).toBe(false);
    expect(observation.coverage.status).toBe("partially_read");
  });

  test("bounds the number of blocks", () => {
    const blocks = Array.from({ length: 2000 }, (_, i) => ({
      id: `b${i}`,
      text: "row text",
      source: "uia" as const,
      bounds: { left: 0, top: i, w: 50, h: 10 },
      readingOrder: i,
    }));
    const observation = buildHostObservation({ ...base, blocks, coverage: { status: "visible" } });
    expect(observation.redactedBlocks.length).toBeLessThanOrEqual(400);
    expect(observation.coverage.status).toBe("partially_read");
  });

  test("withheld observations carry no blocks, focus or continuation", () => {
    const observation = buildHostObservation({
      ...base,
      withheld: true,
      focusedControl: { id: "f", role: "Edit", name: "Secret" },
      blocks: [{ id: "b", text: "secret", source: "uia", bounds: { left: 0, top: 0, w: 9, h: 9 }, readingOrder: 0 }],
      coverage: { status: "partially_read", detail: "x", continuation: "t" },
    });
    expect(observation.redactedBlocks).toEqual([]);
    expect(observation.focusedControl).toBeNull();
    expect(observation.coverage).toEqual({ status: "unreadable" });
    expect(parseObservation(observation).ok).toBe(true);
  });

  test("a switched tab with the same title is refused", () => {
    const observation = buildHostObservation({ ...base, windowToken: "w", documentToken: "tab-1", documentKind: "tab" });
    expect(check(observation, { windowToken: "w", documentToken: "tab-1" })).toBeNull();
    expect(check(observation, { windowToken: "w", documentToken: "tab-2" })).toMatch(/tab|document/i);
    expect(check(observation, { windowToken: "w", documentToken: "" })).toMatch(/tab|document/i);
    expect(check(observation, { windowToken: "" })).toMatch(/window/i);
  });

  test("an epoch change is refused", () => {
    const observation = buildHostObservation(base);
    expect(check(observation, { epoch: 3, observedEpoch: 3 })).toBeNull();
    expect(check(observation, { epoch: 4, observedEpoch: 3 })).toMatch(/control|epoch/i);
    expect(check(observation, { epoch: 4 })).toMatch(/control|epoch/i);
  });

  test("a DPI change is refused", () => {
    const observation = buildHostObservation(base);
    expect(check(observation, { displays: [{ ...display, scaleFactor: 1.5 }] })).toMatch(/scal/i);
  });

  test("bare coordinates are refused on a cropped observation", () => {
    const observation = buildHostObservation(base);
    expect(check(observation, { cropped: true })).toMatch(/part of the screen/i);
    expect(check(observation, { cropped: true, steps: [{ action: "click", element: "Save" }] })).toBeNull();
  });
});
