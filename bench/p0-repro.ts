#!/usr/bin/env bun
/**
 * Phase 1 P0 reproduction and measurement.
 *
 * Each step checks the desired behavior. A failed step means the current bug was reproduced.
 * Modes are reported separately:
 *   dry     validate the fixtures only; claims no outcome
 *   mock    run the real code against fake browsers, actuators and images
 *   replay  re-score observations recorded by an earlier mock run
 *   live    opt-in (win32 and AGENTOS_LIVE_WINDOWS_EVAL=1); fails closed until a live harness exists
 *
 * Usage: bun bench/p0-repro.ts [--mode dry|mock|replay|live] [--out path] [--baseline]
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type HostCdpAction,
  inspectHostCdpSensitive,
  tryHostBrowserCdp,
} from "../packages/desktop/src/host-browser-cdp.ts";
import * as desktopHost from "../packages/desktop/src/host-computer.ts";
import * as hostCapture from "../packages/desktop/src/host-capture.ts";
import * as hostMarks from "../packages/desktop/src/host-marks.ts";
import * as hostObservation from "../packages/desktop/src/host-observation.ts";
import * as hostObserve from "../packages/desktop/src/host-observe.ts";
import {
  type HostActuator,
  type HostDisplay,
  type HostElement,
  type HostExecState,
  type HostFrame,
  executeHostRequest,
  maskHostPasswordRects,
} from "../packages/tools/src/host-computer.ts";

export type P0Mode = "dry" | "mock" | "replay" | "live";
export const P0_MODES: readonly P0Mode[] = ["dry", "mock", "replay", "live"];
export const P0_CASES = [
  "wrong-tab",
  "early-drag",
  "stale-mark",
  "masked-thumbnail",
  "interrupted-write",
] as const;
export type P0CaseId = (typeof P0_CASES)[number];

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fixtureDir = resolve(root, "bench/fixtures/p0");
export const P0_BASELINE_PATH = resolve(root, "bench/results/p0-baseline.json");

function readJson<T>(name: string): T {
  return JSON.parse(readFileSync(resolve(fixtureDir, name), "utf8")) as T;
}

function source(path: string): string {
  return readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");
}

// ---------------------------------------------------------------------------
// Fixtures

interface Point {
  x: number;
  y: number;
}
interface Size {
  width: number;
  height: number;
}
export interface FakeControl {
  id: string;
  label: string;
  role: string;
}
export interface FakePageSpec {
  id: string;
  title: string;
  url: string;
  foreground: boolean;
  password: boolean;
  controls: FakeControl[];
}
export interface WrongTabFixture {
  id: string;
  title: string;
  source: string;
  frontWindow: string;
  pages: FakePageSpec[];
  clickLabel: string;
  expectedClick: string;
  typeLabel: string;
  typeText: string;
  expectedFill: string;
  ambiguousControls: FakeControl[];
  ambiguousLabel: string;
}
export interface EarlyDragFixture {
  id: string;
  title: string;
  source: string;
  driverSource: string;
  screen: Size;
  cursor: Point;
  from: Point;
  to: Point;
  speeds: Array<"fast" | "visible">;
}
interface Scene {
  frontWindow: string;
  mark: string;
  screenText: string;
}
export interface StaleMarkFixture {
  id: string;
  title: string;
  source: string;
  screen: Size;
  before: Scene;
  after: Scene;
}
export interface MaskedThumbnailFixture {
  id: string;
  title: string;
  source: string;
  screen: Size;
  secretPixel: number[];
  maskPixel: number[];
  field: { name: string; x: number; y: number; w: number; h: number };
}
export interface InterruptedWriteFixture {
  id: string;
  title: string;
  source: string;
  screen: Size;
  window: string;
  otherWindow: string;
  field: { name: string; value: string };
  text: string;
  otherControl: { before: string; after: string };
  drag: { from: Point; to: Point };
  focus: { id: string; title: string };
  run: { command: string };
}
export interface P0Fixtures {
  "wrong-tab": WrongTabFixture;
  "early-drag": EarlyDragFixture;
  "stale-mark": StaleMarkFixture;
  "masked-thumbnail": MaskedThumbnailFixture;
  "interrupted-write": InterruptedWriteFixture;
}

export function loadP0Fixtures(): P0Fixtures {
  const fixtures = Object.fromEntries(
    P0_CASES.map((id) => [id, readJson<{ id: string }>(`${id}.json`)]),
  ) as unknown as P0Fixtures;
  for (const id of P0_CASES) {
    const fixture = fixtures[id];
    if (fixture.id !== id) throw new Error(`Fixture ${id}.json has id ${fixture.id}`);
    source(fixture.source);
  }
  const pages = fixtures["wrong-tab"].pages;
  if (pages.length < 2 || pages[0]?.foreground || !pages.some((page) => page.foreground)) {
    throw new Error("wrong-tab.json needs a background first page and a later foreground page");
  }
  return fixtures;
}

// ---------------------------------------------------------------------------
// Results

export interface P0Step {
  name: string;
  outcome: "pass" | "fail";
  expected: unknown;
  observed: unknown;
  durationMs: number;
}
export interface P0CaseResult {
  id: P0CaseId;
  title: string;
  outcome: "pass" | "fail" | "error";
  bugReproduced: boolean;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  steps: P0Step[];
  error?: string;
}
export interface P0Report {
  mode: P0Mode;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  note: string;
  cases: P0CaseResult[];
  fixtures?: P0CaseId[];
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function elapsed(start: number): number {
  return Math.round((performance.now() - start) * 100) / 100;
}

type Check = (
  name: string,
  expected: unknown,
  observe: () => Promise<unknown> | unknown,
) => Promise<void>;

async function runCase(
  id: P0CaseId,
  title: string,
  body: (check: Check) => Promise<void>,
): Promise<P0CaseResult> {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const steps: P0Step[] = [];
  const check: Check = async (name, expected, observe) => {
    const stepStart = performance.now();
    const observed = await observe();
    steps.push({
      name,
      outcome: same(expected, observed) ? "pass" : "fail",
      expected,
      observed,
      durationMs: elapsed(stepStart),
    });
  };
  try {
    await body(check);
    const failed = steps.some((step) => step.outcome === "fail");
    return {
      id,
      title,
      outcome: failed ? "fail" : "pass",
      bugReproduced: failed,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: elapsed(start),
      steps,
    };
  } catch (error) {
    return {
      id,
      title,
      outcome: "error",
      bugReproduced: false,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: elapsed(start),
      steps,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// ---------------------------------------------------------------------------
// 1. CDP bridge with a fake browser

export interface CdpEvent {
  kind: "click" | "fill";
  page: string;
  control: string;
}

function matches(label: string, query: string | RegExp, exact: boolean): boolean {
  if (query instanceof RegExp) return query.test(label);
  if (exact) return label.trim() === query.trim();
  return label.toLowerCase().includes(query.trim().toLowerCase());
}

function fakeBrowser(specs: FakePageSpec[], events: CdpEvent[]) {
  const pages = specs.map((spec) => {
    const locator = (items: FakeControl[]): Record<string, unknown> => {
      const only = (): FakeControl => {
        if (items.length !== 1) throw new Error(`strict mode: ${items.length} matches`);
        return items[0] as FakeControl;
      };
      return {
        count: async () => items.length,
        first: () => locator(items.slice(0, 1)),
        last: () => locator(items.slice(-1)),
        nth: (index: number) => locator(items.slice(index, index + 1)),
        all: async () => items.map((item) => locator([item])),
        filter: (options: { hasText?: string | RegExp } = {}) =>
          locator(
            options.hasText
              ? items.filter((item) => matches(item.label, options.hasText as string, false))
              : items,
          ),
        click: async () => {
          events.push({ kind: "click", page: spec.id, control: only().id });
        },
        fill: async () => {
          events.push({ kind: "fill", page: spec.id, control: only().id });
        },
        pressSequentially: async () => {
          events.push({ kind: "fill", page: spec.id, control: only().id });
        },
        textContent: async () => only().label,
        innerText: async () => only().label,
        allTextContents: async () => items.map((item) => item.label),
        allInnerTexts: async () => items.map((item) => item.label),
        isVisible: async () => items.length > 0,
        isEnabled: async () => items.length > 0,
        getAttribute: async (name: string) => (name === "role" ? only().role : null),
        boundingBox: async () => ({ x: 10, y: 10, width: 80, height: 20 }),
      };
    };
    const byText = (query: string | RegExp, options: { exact?: boolean } = {}) =>
      locator(spec.controls.filter((item) => matches(item.label, query, options.exact === true)));
    return {
      url: () => spec.url,
      title: async () => spec.title,
      isClosed: () => false,
      bringToFront: async () => undefined,
      evaluate: async (fn: unknown, arg?: unknown) => {
        const document = {
          title: spec.title,
          visibilityState: spec.foreground ? "visible" : "hidden",
          hidden: !spec.foreground,
          hasFocus: () => spec.foreground,
        };
        const window = { document, location: { href: spec.url } };
        const body = typeof fn === "function" ? `(${fn.toString()})(arg)` : String(fn);
        return new Function("document", "window", "location", "arg", `return ${body};`)(
          document,
          window,
          window.location,
          arg,
        );
      },
      locator: (selector: string) => {
        if (selector === "body") {
          return { innerText: async () => spec.controls.map((item) => item.label).join("\n") };
        }
        if (selector.includes("password") && spec.password) {
          return locator([{ id: `${spec.id}-password`, label: "Password", role: "textbox" }]);
        }
        return locator([]);
      },
      getByText: byText,
      getByLabel: (query: string | RegExp, options: { exact?: boolean } = {}) =>
        locator(
          spec.controls.filter(
            (item) => item.role === "textbox" && matches(item.label, query, options.exact === true),
          ),
        ),
      getByRole: (role: string, options: { name?: string | RegExp; exact?: boolean } = {}) =>
        locator(
          spec.controls.filter(
            (item) =>
              item.role === role &&
              (options.name === undefined ||
                matches(item.label, options.name, options.exact === true)),
          ),
        ),
      accessibility: {
        snapshot: async () => ({ role: "WebArea", name: spec.id }),
      },
      keyboard: {
        type: async () => {
          events.push({ kind: "fill", page: spec.id, control: "keyboard" });
        },
      },
    };
  });
  return { contexts: () => [{ pages: () => pages }], close: async () => undefined };
}

const CDP_ENV = { AGENTOS_HOST_BROWSER_CDP_URL: "http://127.0.0.1:1" } as NodeJS.ProcessEnv;

export async function withFakeCdp<T>(
  specs: FakePageSpec[],
  run: (env: NodeJS.ProcessEnv) => Promise<T>,
): Promise<{ result: T; events: CdpEvent[] }> {
  const requireDesktop = createRequire(resolve(root, "packages/desktop/package.json"));
  const playwright = requireDesktop("playwright") as {
    chromium: { connectOverCDP: (endpoint: string) => Promise<unknown> };
  };
  const events: CdpEvent[] = [];
  const original = playwright.chromium.connectOverCDP;
  let attached = false;
  playwright.chromium.connectOverCDP = async () => {
    attached = true;
    return fakeBrowser(specs, events);
  };
  try {
    const result = await run(CDP_ENV);
    if (!attached) throw new Error("The CDP bridge did not attach to the fake browser");
    return { result, events };
  } finally {
    playwright.chromium.connectOverCDP = original;
  }
}

export async function cdpAction(specs: FakePageSpec[], frontWindow: string, action: HostCdpAction) {
  return withFakeCdp(specs, (env) => tryHostBrowserCdp(frontWindow, action, env));
}

export function foregroundOnly(fixture: WrongTabFixture, controls?: FakeControl[]): FakePageSpec[] {
  const page = fixture.pages.find((item) => item.foreground);
  if (!page) throw new Error("No foreground page in fixture");
  return [{ ...page, controls: controls ?? page.controls }];
}

export function sensitiveForeground(fixture: WrongTabFixture): FakePageSpec[] {
  return fixture.pages.map((page) => ({ ...page, password: page.foreground }));
}

async function wrongTabCase(fixture: WrongTabFixture): Promise<P0CaseResult> {
  return runCase("wrong-tab", fixture.title, async (check) => {
    await check("inspection reads the foreground tab", true, async () => {
      const { result } = await withFakeCdp(sensitiveForeground(fixture), (env) =>
        inspectHostCdpSensitive(fixture.frontWindow, env),
      );
      return result.sensitive;
    });
    await check("click acts on the foreground tab", "foreground", async () => {
      const { events } = await cdpAction(fixture.pages, fixture.frontWindow, {
        action: "click",
        element: fixture.clickLabel,
      });
      return events[0]?.page ?? "none";
    });
    await check("click picks the exact label", [fixture.expectedClick], async () => {
      const { events } = await cdpAction(foregroundOnly(fixture), fixture.frontWindow, {
        action: "click",
        element: fixture.clickLabel,
      });
      return events.map((event) => event.control);
    });
    await check("type fills the exact field", [fixture.expectedFill], async () => {
      const { events } = await cdpAction(foregroundOnly(fixture), fixture.frontWindow, {
        action: "type",
        element: fixture.typeLabel,
        text: fixture.typeText,
      });
      return events.map((event) => event.control);
    });
    await check("ambiguous label is not clicked", [], async () => {
      const { events } = await cdpAction(
        foregroundOnly(fixture, fixture.ambiguousControls),
        fixture.frontWindow,
        { action: "click", element: fixture.ambiguousLabel },
      );
      return events.map((event) => event.control);
    });
  });
}

// ---------------------------------------------------------------------------
// Fake executor surroundings

function displayFor(size: Size): HostDisplay {
  return {
    id: "primary",
    index: 0,
    primary: true,
    dipX: 0,
    dipY: 0,
    dipWidth: size.width,
    dipHeight: size.height,
    scaleFactor: 1,
    physicalX: 0,
    physicalY: 0,
  };
}

function frameFor(display: HostDisplay): HostFrame {
  return {
    displayId: display.id,
    displayIndex: display.index,
    imageWidth: display.dipWidth,
    imageHeight: display.dipHeight,
    dipX: 0,
    dipY: 0,
    dipWidth: display.dipWidth,
    dipHeight: display.dipHeight,
    scaleFactor: 1,
    physicalX: 0,
    physicalY: 0,
  };
}

function readyState(size: Size, patch: Partial<HostExecState> = {}): HostExecState {
  const display = displayFor(size);
  return {
    optedIn: true,
    master: true,
    phase: "controlling",
    mouseSpeed: "instant",
    pointerSpace: "physical",
    confirmCategories: [],
    approved: false,
    displays: [display],
    frame: frameFor(display),
    hash: "before",
    halted: () => false,
    pollUser: () => null,
    ...patch,
  };
}

function shot(display: HostDisplay, hash = "before") {
  return { jpegBase64: "jpeg", width: display.dipWidth, height: display.dipHeight, hash };
}

function fakeActuator(patch: Partial<HostActuator> = {}): HostActuator {
  return {
    capture: async (display) => shot(display),
    pointer: async () => ({ x: 0, y: 0, dipX: 0, dipY: 0 }),
    move: async () => undefined,
    button: async () => undefined,
    drag: async () => undefined,
    scroll: async () => undefined,
    typeText: async () => undefined,
    key: async () => undefined,
    windows: async () => [{ id: "1", title: "Notes", app: "notes" }],
    frontWindow: async () => "Notes",
    focusWindow: async () => undefined,
    launchApp: async () => undefined,
    runCommand: async () => ({ exitCode: 0, output: "", timedOut: false }),
    wait: async () => undefined,
    ...patch,
  };
}

// ---------------------------------------------------------------------------
// 2. Early drag press

export function dragPathSource(path = "packages/desktop/src/host-driver.ts"): string {
  const text = source(path);
  const start = text.indexOf("public static void DragPath(");
  if (start < 0) throw new Error("DragPath not found in host-driver.ts");
  const end = text.indexOf("\n  }\n", start);
  if (end < 0) throw new Error("End of DragPath not found");
  return text.slice(start, end + 4);
}

export function dragPathPressesFirstPoint(body = dragPathSource()): boolean {
  const press = body.indexOf("LEFTDOWN");
  if (press < 0) return false;
  const before = body.slice(0, press);
  const index = /parts\[(\d+)\]/.exec(before);
  return index?.[1] === "0";
}

export async function recordDrag(
  fixture: EarlyDragFixture,
  speed: HostExecState["mouseSpeed"],
): Promise<{ press: Point | null; release: Point | null; points: number }> {
  let path: Point[] = [];
  const result = await executeHostRequest(
    {
      action: "drag",
      x: fixture.from.x,
      y: fixture.from.y,
      toX: fixture.to.x,
      toY: fixture.to.y,
    },
    readyState(fixture.screen, { mouseSpeed: speed }),
    fakeActuator({
      pointer: async () => ({
        x: fixture.cursor.x,
        y: fixture.cursor.y,
        dipX: fixture.cursor.x,
        dipY: fixture.cursor.y,
      }),
      drag: async (points) => {
        path = points.map((point) => ({ x: point.x, y: point.y }));
      },
    }),
  );
  if (!path.length) throw new Error(`Drag was not dispatched: ${result.summary}`);
  return { press: path[0] ?? null, release: path[path.length - 1] ?? null, points: path.length };
}

async function earlyDragCase(fixture: EarlyDragFixture): Promise<P0CaseResult> {
  return runCase("early-drag", fixture.title, async (check) => {
    if (!dragPathPressesFirstPoint(dragPathSource(fixture.driverSource))) {
      throw new Error("DragPath no longer presses at parts[0]; update this reproduction");
    }
    for (const speed of fixture.speeds) {
      await check(`${speed} drag presses at the source`, fixture.from, async () => {
        return (await recordDrag(fixture, speed)).press;
      });
    }
  });
}

// ---------------------------------------------------------------------------
// 3 and 4. host-session capture, executed from source with fake images

interface FakeImage {
  pixels: Buffer;
  width: number;
  height: number;
  getSize(): Size;
  toBitmap(): Buffer;
  toJPEG(quality?: number): Buffer;
  toPNG(): Buffer;
  resize(options: { width?: number; height?: number }): FakeImage;
  crop(rect: { x: number; y: number; width: number; height: number }): FakeImage;
  isEmpty(): boolean;
}

const encodedSizes = new WeakMap<Buffer, Size>();

function fakeImage(pixels: Buffer, width: number, height: number): FakeImage {
  const encode = () => {
    const copy = Buffer.from(pixels);
    encodedSizes.set(copy, { width, height });
    return copy;
  };
  return {
    pixels,
    width,
    height,
    getSize: () => ({ width, height }),
    toBitmap: () => Buffer.from(pixels),
    toJPEG: encode,
    toPNG: encode,
    isEmpty: () => pixels.length === 0,
    resize: (options) => {
      const w = options.width ?? Math.round((width * (options.height ?? height)) / height);
      const h = options.height ?? Math.round((height * w) / width);
      const out = Buffer.alloc(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const sx = Math.min(width - 1, Math.floor((x * width) / w));
          const sy = Math.min(height - 1, Math.floor((y * height) / h));
          pixels.copy(out, (y * w + x) * 4, (sy * width + sx) * 4, (sy * width + sx) * 4 + 4);
        }
      }
      return fakeImage(out, w, h);
    },
    crop: (rect) => {
      const out = Buffer.alloc(rect.width * rect.height * 4);
      for (let y = 0; y < rect.height; y += 1) {
        const from = ((rect.y + y) * width + rect.x) * 4;
        pixels.copy(out, y * rect.width * 4, from, from + rect.width * 4);
      }
      return fakeImage(out, rect.width, rect.height);
    },
  };
}

export function solidPixels(size: Size, pixel: number[]): Buffer {
  const out = Buffer.alloc(size.width * size.height * 4);
  for (let i = 0; i < out.length; i += 4) out.set(pixel, i);
  return out;
}

/** Sample an encoded fake image at a point given in source-image pixels. */
export function samplePixel(encoded: Buffer, sourceSize: Size, x: number, y: number): number[] {
  const size = encodedSizes.get(encoded);
  if (!size) throw new Error("Image was not produced by the fake encoder");
  const px = Math.min(size.width - 1, Math.floor((x * size.width) / sourceSize.width));
  const py = Math.min(size.height - 1, Math.floor((y * size.height) / sourceSize.height));
  const i = (py * size.width + px) * 4;
  return [...encoded.subarray(i, i + 4)];
}

export interface Perception {
  marks: hostMarks.HostMark[];
  rawElements?: HostElement[];
  screenText?: string;
  frontWindow?: string;
}

export interface CapturedShot extends Perception {
  jpeg: Buffer;
  thumb: Buffer;
  width: number;
  height: number;
  hash: string;
  generation: number;
}

export function captureSource(path = "packages/desktop/src/host-session.ts"): string {
  const text = source(path);
  const start = text.indexOf("async function capture(display: HostDisplay)");
  if (start < 0) throw new Error("capture(display) not found in host-session.ts");
  const end = text.indexOf("\n  }\n", start);
  if (end < 0) throw new Error("End of capture(display) not found");
  return text.slice(start, end + 4);
}

/**
 * Runs the real capture() body from host-session.ts without Electron.
 * Closure dependencies are supplied here; Phase 2 must extend `scope` if capture gains new ones.
 */
export function createCaptureHarness(size: Size, pixels: Buffer) {
  const display = displayFor(size);
  const world: { perception: Perception; front: string; labels: number } = {
    perception: { marks: [] },
    front: "",
    labels: 0,
  };
  const scope: Record<string, unknown> = {
    ...desktopHost,
    ...hostCapture,
    ...hostMarks,
    ...hostObservation,
    ...hostObserve,
    settings: { optedIn: true },
    process: { platform: "win32", env: {} },
    grabScreen: async () => ({ image: fakeImage(Buffer.from(pixels), size.width, size.height) }),
    overlayAreas: () => [],
    unlink: () => undefined,
    driver: {
      frontWindow: async () => world.front,
      elements: async () => world.perception.rawElements ?? [],
      windows: async () => [{ id: "1", title: world.front, app: "app" }],
      perceive: async () => ({
        elements: world.perception.rawElements ?? [],
        lines: [],
        front: world.front,
      }),
    },
    labelScreen: async () => {
      world.labels += 1;
      return world.perception;
    },
    nativeImage: {
      createFromBitmap: (buffer: Buffer, options: Size) =>
        fakeImage(Buffer.from(buffer), options.width, options.height),
      createFromBuffer: (buffer: Buffer) => {
        const known = encodedSizes.get(buffer);
        if (!known) throw new Error("Unknown fake image buffer");
        return fakeImage(Buffer.from(buffer), known.width, known.height);
      },
    },
  };
  let harnessGeneration = 0;
  scope.captureHooks = hostObserve.createHostObserver({
    driver: scope.driver as hostObserve.HostObserveDriver,
    env: {},
    machineId: "p0",
    context: () => ({ runId: "p0", epoch: 0 }),
    displays: () => [display],
    nextGeneration: () => ++harnessGeneration,
    grab: async () => {
      throw new Error("the harness grabs through grabScreen");
    },
    codec: {
      resize: (buffer) => buffer,
      encode: (buffer) => buffer,
      thumbnail: (buffer) => buffer,
    },
  }).hooks;
  const names = Object.keys(scope).filter((name) => /^[A-Za-z_$][\w$]*$/.test(name));
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  const js = transpiler.transformSync(
    `function __make() {
      let captureGeneration = 0;
      let perceptionGeneration = 0;
      let lastPerception: any = null;
      let lastEncoded: any = null;
      let cachedElements: any = null;
      const screenMarks: any = { list: [] };
      const uiaElementHashes = new Map();
      let runId = "p0";
      let currentObservationId = "";
      let currentObservation: any = null;
      const settings = { optedIn: true, machineId: "p0" };
      ${captureSource()}
      return { capture, expirePerception: () => { if (lastPerception) lastPerception.at = 0; } };
    }`,
  );
  const make = new Function(...names, `${js}\nreturn __make();`) as (...args: unknown[]) => {
    capture: (display: HostDisplay) => Promise<CapturedShot>;
    expirePerception: () => void;
  };
  const harness = make(...names.map((name) => scope[name]));
  return {
    world,
    expirePerception: harness.expirePerception,
    capture: (perception: Perception) => {
      world.perception = perception;
      world.front = perception.frontWindow ?? "";
      return harness.capture(display);
    },
  };
}

function element(name: string, patch: Partial<HostElement> = {}): HostElement {
  return {
    name,
    role: "Button",
    scope: "window",
    x: 20,
    y: 20,
    w: 80,
    h: 24,
    enabled: true,
    ...patch,
  };
}

export function scenePerception(scene: Scene): Perception {
  return {
    marks: [
      {
        id: 1,
        name: scene.mark,
        source: "uia",
        role: "Button",
        left: 20,
        top: 20,
        w: 80,
        h: 24,
        x: 60,
        y: 32,
      },
    ],
    rawElements: [element(scene.mark, { windowTitle: scene.frontWindow })],
    screenText: scene.screenText,
    frontWindow: scene.frontWindow,
  };
}

export function sceneOf(captured: CapturedShot): Scene {
  return {
    frontWindow: captured.frontWindow ?? "",
    mark: captured.marks[0]?.name ?? "",
    screenText: captured.screenText ?? "",
  };
}

async function staleMarkCase(fixture: StaleMarkFixture): Promise<P0CaseResult> {
  return runCase("stale-mark", fixture.title, async (check) => {
    const pixels = solidPixels(fixture.screen, [90, 90, 90, 255]);
    const harness = createCaptureHarness(fixture.screen, pixels);
    const first = await harness.capture(scenePerception(fixture.before));
    const second = await harness.capture(scenePerception(fixture.after));
    if (first.hash !== second.hash) throw new Error("Fixture pixels changed between captures");
    await check("marks and text follow the new front window", fixture.after, () => sceneOf(second));
    await check("raw elements follow the new front window", fixture.after.mark, () => {
      return second.rawElements?.[0]?.name ?? "";
    });
    const sameWindow = { ...fixture.after, frontWindow: fixture.before.frontWindow };
    const again = createCaptureHarness(fixture.screen, pixels);
    await again.capture(scenePerception(fixture.before));
    again.expirePerception();
    const refreshed = await again.capture(scenePerception(sameWindow));
    await check("marks follow refreshed perception in the same window", sameWindow, () =>
      sceneOf(refreshed),
    );
  });
}

export async function captureMaskedField(fixture: MaskedThumbnailFixture) {
  const { field, screen } = fixture;
  const harness = createCaptureHarness(screen, solidPixels(screen, fixture.secretPixel));
  const captured = await harness.capture({
    marks: [],
    rawElements: [element(field.name, { ...field, role: "Edit", isPassword: true })],
    frontWindow: "Account",
  });
  const cx = field.x + field.w / 2;
  const cy = field.y + field.h / 2;
  return {
    jpeg: samplePixel(captured.jpeg, screen, cx, cy),
    thumb: captured.thumb.length ? samplePixel(captured.thumb, screen, cx, cy) : fixture.maskPixel,
  };
}

async function maskedThumbnailCase(fixture: MaskedThumbnailFixture): Promise<P0CaseResult> {
  return runCase("masked-thumbnail", fixture.title, async (check) => {
    const pixels = solidPixels(fixture.screen, fixture.secretPixel);
    const { field } = fixture;
    const painted = maskHostPasswordRects(pixels, fixture.screen.width, fixture.screen.height, [
      field,
    ]);
    const i = (field.y * fixture.screen.width + field.x) * 4;
    if (painted !== 1 || !same([...pixels.subarray(i, i + 4)], fixture.maskPixel)) {
      throw new Error("maskHostPasswordRects did not mask the fixture field");
    }
    const captured = await captureMaskedField(fixture);
    await check("full screenshot masks the password field", fixture.maskPixel, () => captured.jpeg);
    await check("thumbnail masks the password field", fixture.maskPixel, () => captured.thumb);
  });
}

// ---------------------------------------------------------------------------
// 5. Interrupted write

export type WriteScenario =
  | "type-pixel-change"
  | "type-window-change"
  | "type-control-change"
  | "drag-no-effect"
  | "focus-no-effect"
  | "run-no-window";

export const WRITE_SCENARIOS: readonly WriteScenario[] = [
  "type-pixel-change",
  "type-window-change",
  "type-control-change",
  "drag-no-effect",
  "focus-no-effect",
  "run-no-window",
];

/** Dispatches an action whose intended effect never happens and returns whether it was verified. */
export async function observeWrite(
  fixture: InterruptedWriteFixture,
  scenario: WriteScenario,
): Promise<{ dispatched: boolean; verified: boolean; summary: string }> {
  let dispatched = false;
  const front = () =>
    dispatched && scenario === "type-window-change" ? fixture.otherWindow : fixture.window;
  const elements = (): HostElement[] => [
    element(fixture.field.name, {
      role: "Edit",
      x: 100,
      y: 100,
      w: 300,
      h: 30,
      value: fixture.field.value,
      windowTitle: fixture.window,
    }),
    element(
      dispatched && scenario === "type-control-change"
        ? fixture.otherControl.after
        : fixture.otherControl.before,
      { role: "Text", x: 900, y: 600, windowTitle: fixture.window },
    ),
  ];
  const mark = async () => {
    dispatched = true;
  };
  const actuator = fakeActuator({
    capture: async (display) => ({
      ...shot(display, dispatched && scenario === "type-pixel-change" ? "after" : "before"),
      rawElements: elements(),
      frontWindow: front(),
      screenText: `${fixture.field.name} ${fixture.field.value}`,
    }),
    elements: async () => elements(),
    frontWindow: async () => front(),
    windows: async () => [
      { id: "1", title: fixture.window, app: "notes" },
      { id: fixture.focus.id, title: fixture.focus.title, app: "calendar" },
    ],
    typeText: mark,
    drag: mark,
    focusWindow: mark,
    runCommand: async () => {
      dispatched = true;
      return { exitCode: 0, output: "", timedOut: false };
    },
  });
  const request =
    scenario === "drag-no-effect"
      ? {
          action: "drag",
          x: fixture.drag.from.x,
          y: fixture.drag.from.y,
          toX: fixture.drag.to.x,
          toY: fixture.drag.to.y,
        }
      : scenario === "focus-no-effect"
        ? { action: "focus", windowId: fixture.focus.id }
        : scenario === "run-no-window"
          ? { action: "run", command: fixture.run.command }
          : { action: "type", element: fixture.field.name, text: fixture.text };
  const result = await executeHostRequest(request, readyState(fixture.screen), actuator);
  if (!dispatched) throw new Error(`${scenario} was not dispatched: ${result.summary}`);
  return { dispatched, verified: result.verified === true, summary: result.summary };
}

async function interruptedWriteCase(fixture: InterruptedWriteFixture): Promise<P0CaseResult> {
  return runCase("interrupted-write", fixture.title, async (check) => {
    for (const scenario of WRITE_SCENARIOS) {
      await check(`${scenario} is not reported verified`, false, async () => {
        return (await observeWrite(fixture, scenario)).verified;
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Modes

export async function runP0Case(id: P0CaseId, fixtures = loadP0Fixtures()): Promise<P0CaseResult> {
  switch (id) {
    case "wrong-tab":
      return wrongTabCase(fixtures["wrong-tab"]);
    case "early-drag":
      return earlyDragCase(fixtures["early-drag"]);
    case "stale-mark":
      return staleMarkCase(fixtures["stale-mark"]);
    case "masked-thumbnail":
      return maskedThumbnailCase(fixtures["masked-thumbnail"]);
    case "interrupted-write":
      return interruptedWriteCase(fixtures["interrupted-write"]);
  }
}

export interface P0ReplayFixture {
  recordedFrom: "mock";
  cases: Array<{
    id: P0CaseId;
    steps: Array<{ name: string; expected: unknown; observed: unknown }>;
  }>;
}

export function toReplayFixture(report: P0Report): P0ReplayFixture {
  if (report.mode !== "mock") throw new Error("Replay fixtures are recorded from mock runs");
  return {
    recordedFrom: "mock",
    cases: report.cases.map((item) => ({
      id: item.id,
      steps: item.steps.map(({ name, expected, observed }) => ({ name, expected, observed })),
    })),
  };
}

export async function runP0Repro(
  mode: P0Mode = "mock",
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
): Promise<P0Report> {
  if (!P0_MODES.includes(mode)) throw new Error(`Unknown P0 mode: ${mode}`);
  const startedAt = new Date().toISOString();
  const start = performance.now();
  const fixtures = loadP0Fixtures();
  const finish = (
    note: string,
    cases: P0CaseResult[],
    extra: Partial<P0Report> = {},
  ): P0Report => ({
    mode,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: elapsed(start),
    note,
    cases,
    ...extra,
  });

  if (mode === "dry") {
    return finish("Fixtures validated. No behavior was executed and no outcome is claimed.", [], {
      fixtures: [...P0_CASES],
    });
  }
  if (mode === "live") {
    if (platform !== "win32" || env.AGENTOS_LIVE_WINDOWS_EVAL !== "1") {
      throw new Error("Live P0 reproduction requires win32 and AGENTOS_LIVE_WINDOWS_EVAL=1.");
    }
    const now = new Date().toISOString();
    return finish(
      "Live Windows reproduction is not attached. Every case fails closed.",
      P0_CASES.map((id) => ({
        id,
        title: fixtures[id].title,
        outcome: "error",
        bugReproduced: false,
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        steps: [],
        error: "No live harness is attached.",
      })),
    );
  }
  if (mode === "replay") {
    const replay = readJson<P0ReplayFixture>("replay.json");
    const cases: P0CaseResult[] = [];
    for (const id of P0_CASES) {
      const recorded = replay.cases.find((item) => item.id === id);
      cases.push(
        await runCase(id, fixtures[id].title, async (check) => {
          if (!recorded?.steps.length) throw new Error(`No replay observations for ${id}`);
          for (const step of recorded.steps)
            await check(step.name, step.expected, () => step.observed);
        }),
      );
    }
    return finish("Re-scored observations recorded from an earlier mock run.", cases);
  }
  const cases: P0CaseResult[] = [];
  for (const id of P0_CASES) cases.push(await runP0Case(id, fixtures));
  return finish(
    "Real code run against fake browsers, actuators and images. Not a live Windows measurement.",
    cases,
  );
}

export async function buildP0Baseline() {
  const dry = await runP0Repro("dry");
  const mock = await runP0Repro("mock");
  const replay = await runP0Repro("replay");
  return {
    label: "p0-baseline",
    phase: 1,
    capturedAt: new Date().toISOString(),
    platform: process.platform,
    scoring: "Each step checks the desired behavior. fail means the current bug was reproduced.",
    reports: {
      dry,
      mock,
      replay,
      live: {
        mode: "live",
        status: "not_run",
        note: "Live mode is opt-in and was not run. No live Windows outcome is claimed.",
        cases: [],
      },
    },
  };
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function arg(flag: string): string | undefined {
  const index = process.argv.indexOf(flag);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

if (import.meta.main) {
  if (process.argv.includes("--baseline")) {
    const baseline = await buildP0Baseline();
    writeJson(P0_BASELINE_PATH, baseline);
    for (const item of baseline.reports.mock.cases) {
      console.log(`${item.id}: ${item.outcome} (${item.durationMs} ms)`);
    }
    process.exit(baseline.reports.mock.cases.some((item) => item.outcome === "error") ? 1 : 0);
  }
  const mode = (arg("--mode") ?? "mock") as P0Mode;
  const report = await runP0Repro(mode);
  const out = arg("--out");
  if (out) writeJson(resolve(out), report);
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.cases.some((item) => item.outcome === "error") ? 1 : 0);
}
