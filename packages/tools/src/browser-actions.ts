/** Playwright mouse, keyboard, and accessibility actions for the computer-use loop. */

import type { Page } from "playwright";
import {
  type PageState,
  boxMoved,
  readPageState,
  stateEffect,
  uniqueSelector,
  uniqueTextLocator,
} from "./browser-verify.ts";
import {
  alternateTarget,
  autoRecoveryFromNextAction,
  chooseRecovery,
  credentialWall,
  expectRecoverySteps,
  findDismissControl,
  markRef,
  needsUser,
  retryBackoffMs,
  shouldPaste,
  targetRefusal,
  zoomClip,
} from "./computer-recovery.ts";
import {
  type ComputerRequest,
  type ModelImage,
  type ScreenGeometry,
  type StuckState,
  type TargetElement,
  type TaskMemory,
  actionSignature,
  cssToImage,
  emptyMemory,
  emptyStuck,
  elementKey,
  findUniqueElement,
  formatProgress,
  imageToCss,
  interpretClickSelector,
  jpegSize,
  nextActionFromStuck,
  nextJpegQuality,
  normalizeKey,
  noteProgress,
  noteStuck,
  rebaseStuck,
  rememberPlan,
  resolveElement,
  sameRef,
  screenFingerprint,
  summarizeElements,
  visualHash,
} from "./computer-use.ts";
import {
  type MarkBox,
  clearMarkOverlay,
  markBoxesFromElements,
  paintMarksForShot,
} from "./harness-session.ts";

type MarkSource = (page: Page) => Promise<readonly MarkBox[]>;
const markSources = new WeakMap<Page, MarkSource>();

/**
 * Tree mode numbers refs from the accessibility tree; DOM-order badges would put a
 * different control under the same @eN. While set, screenshots paint these boxes instead.
 */
export function setMarkSource(page: Page, source: MarkSource | null): void {
  if (source) markSources.set(page, source);
  else markSources.delete(page);
}

export interface ComputerRuntime {
  geometry: ScreenGeometry | null;
  elements: TargetElement[];
  stuck: StuckState;
  plan: string;
  lastShotAt: number;
  memory: TaskMemory;
  lastImage?: ModelImage;
  lastVisual: string;
}

export interface ComputerHooks {
  /** Move the OS pointer in viewport CSS pixels. Failures are ignored by the caller. */
  movePointer?: (point: { x: number; y: number }) => void;
  /** x/y were resolved from an accessibility ref; do not re-resolve them on the DOM list. */
  pinned?: boolean;
}

export interface ComputerOutcome {
  runtime: ComputerRuntime;
  result: Record<string, unknown>;
  image?: ModelImage;
}

interface RawElement {
  role: string;
  name: string;
  selector: string;
  x: number;
  y: number;
  width: number;
  height: number;
  iconOnly: boolean;
  disabled: boolean;
  overlay?: boolean;
  offscreen?: boolean;
  state?: string;
  context?: string;
  docX?: number;
  docY?: number;
  covered?: string;
}

interface Observed {
  runtime: ComputerRuntime;
  geo: ScreenGeometry;
  url: string;
  image?: ModelImage;
  imageBytes: number;
  visual: string;
}

export function emptyRuntime(): ComputerRuntime {
  return {
    geometry: null,
    elements: [],
    stuck: emptyStuck(),
    plan: "",
    lastShotAt: 0,
    memory: emptyMemory(),
    lastVisual: "",
  };
}

export async function runComputerAction(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks = {},
): Promise<ComputerOutcome> {
  const started = performance.now();
  const marked = markRef(request.mark);
  const actionRequest = marked && !request.ref ? { ...request, ref: marked } : request;
  try {
    if (actionRequest.action === "plan") return planUpdate(actionRequest, runtime);
    if (actionRequest.action === "zoom") return await zoom(page, actionRequest, runtime, started);
    if (actionRequest.action === "wait")
      return await waitQuiet(page, actionRequest, runtime, started);
    if (actionRequest.action === "screenshot")
      return await look(page, actionRequest, runtime, started);
    if (actionRequest.action === "find" || actionRequest.action === "read") {
      return {
        runtime,
        result: {
          ok: false,
          action: actionRequest.action,
          message: "This action is handled by the browser session tree path.",
        },
      };
    }
    if (actionRequest.action === "key")
      return await pressKey(page, actionRequest, runtime, started);
    if (actionRequest.action === "type")
      return await typeText(page, actionRequest, runtime, hooks, started);
    if (actionRequest.action === "scroll")
      return await scrollWheel(page, actionRequest, runtime, hooks, started);
    if (actionRequest.action === "drag")
      return await dragPointer(page, actionRequest, runtime, hooks, started);
    if (actionRequest.action === "hover")
      return await hoverPointer(page, actionRequest, runtime, hooks, started);
    if (actionRequest.action === "move")
      return await movePointer(page, actionRequest, runtime, hooks, started);
    if (
      actionRequest.action === "tabs" ||
      actionRequest.action === "switch_tab" ||
      actionRequest.action === "navigate" ||
      actionRequest.action === "new_tab" ||
      actionRequest.action === "dialog" ||
      actionRequest.action === "upload" ||
      actionRequest.action === "download"
    ) {
      return {
        runtime,
        result: {
          ok: false,
          action: actionRequest.action,
          message: "This action is handled by the browser session.",
        },
      };
    }
    await waitForQuiet(page);
    return await performClick(
      page,
      {
        ref: actionRequest.ref,
        query: actionRequest.query,
        x: actionRequest.x,
        y: actionRequest.y,
        button: actionRequest.action === "right_click" ? "right" : "left",
        clickCount: actionRequest.action === "double_click" ? 2 : 1,
        plan: actionRequest.plan,
        expect: actionRequest.expect,
        role: actionRequest.role,
        scope: actionRequest.scope,
      },
      runtime,
      hooks,
      started,
    );
  } catch (err) {
    return {
      runtime,
      result: {
        error: err instanceof Error ? err.message : String(err),
        durationMs: Math.round(performance.now() - started),
      },
    };
  }
}

export async function performClick(
  page: Page,
  input: {
    selector?: string;
    ref?: string;
    query?: string;
    x?: number;
    y?: number;
    button?: "left" | "right";
    clickCount?: number;
    plan?: string;
    expect?: string;
    role?: string;
    scope?: string;
  },
  runtime: ComputerRuntime,
  hooks: ComputerHooks = {},
  started = performance.now(),
): Promise<ComputerOutcome> {
  const wall = credentialWall(page.url(), runtime.elements, input.query ?? input.selector);
  if (wall) {
    return {
      runtime,
      result: { ok: false, askUser: true, action: "click", message: wall, pausedForUser: true },
    };
  }
  const first = await clickOnce(page, input, runtime, hooks, started);
  const target = first.result.target as { name?: unknown } | undefined;
  const retrySafe = expectRecoverySteps({
    action: "click",
    changed: first.result.changed !== false,
    targetName: `${String(target?.name ?? "")} ${input.query ?? ""}`,
  }).includes("retry");
  if (
    retrySafe &&
    first.result.ok !== false &&
    first.result.askUser !== true &&
    (input.clickCount ?? 1) === 1
  ) {
    await page.waitForTimeout(retryBackoffMs(1));
    // The harness's own retry is not a second model attempt; count it once.
    const again = await clickOnce(
      page,
      input,
      { ...first.runtime, stuck: runtime.stuck },
      hooks,
      started,
    );
    again.result.retried = true;
    return again;
  }
  return first;
}

async function clickOnce(
  page: Page,
  input: {
    selector?: string;
    ref?: string;
    query?: string;
    x?: number;
    y?: number;
    button?: "left" | "right";
    clickCount?: number;
    plan?: string;
    expect?: string;
    role?: string;
    scope?: string;
  },
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const fromQuery = input.query ? interpretClickSelector(input.query) : {};
  const interpreted = input.selector
    ? interpretClickSelector(input.selector)
    : fromQuery.selector
      ? fromQuery
      : {};
  const query =
    interpreted.query ??
    (fromQuery.selector ? undefined : input.query) ??
    queryFromSelector(input.selector);
  const trace: string[] = [];
  if (!interpreted.selector) {
    const dismissed = await dismissBlocker(page, hooks, query, input.ref);
    if (dismissed) trace.push(`dismissed ${dismissed}`);
  }
  if (interpreted.selector) {
    const picked = await uniqueSelector(page, interpreted.selector);
    if (picked.kind === "ambiguous") {
      return refuse(
        page,
        runtime,
        targetRefusal("click", "ambiguous", `${picked.count} elements match ${interpreted.selector}`),
        started,
      );
    }
    if (picked.kind === "unique") {
      await picked.locator.scrollIntoViewIfNeeded({ timeout: 2_000 }).catch(() => {});
    }
    const box =
      picked.kind === "unique"
        ? await picked.locator.boundingBox({ timeout: 800 }).catch(() => null)
        : null;
    if (box && picked.kind === "unique") {
      const cover = await picked.locator
        .evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          if (!hit || node.contains(hit) || hit.contains(node)) return "";
          return (hit.getAttribute("aria-label") || hit.textContent || hit.tagName).trim().slice(0, 60) || "another element";
        })
        .catch(() => "");
      if (cover) {
        return refuse(
          page,
          runtime,
          targetRefusal("click", "occluded", `${cover} covers ${interpreted.selector}`),
          started,
        );
      }
      const elements = await readElements(page);
      const before = screenFingerprint(page.url(), elements);
      const state = await readPageState(page);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await clickAt(page, x, y, input.button ?? "left", input.clickCount ?? 1, hooks);
      return finish(
        page,
        runtime,
        clickRequest(input),
        before,
        {
          action: "click",
          target: { selector: interpreted.selector },
          reason: "element box",
          css: { x: Math.round(x), y: Math.round(y) },
          ...(trace.length ? { trace } : {}),
          ...(input.plan ? { plan: input.plan } : {}),
        },
        started,
        state,
      );
    }
  }
  let elements = await settleElements(page, runtime, query);
  const geo = geometryOf(runtime, await viewportOf(page));
  const aim = {
    ref: input.ref,
    query,
    x: input.x,
    y: input.y,
    role: input.role,
    scope: input.scope,
    action: "click",
    pinned: hooks.pinned,
  };
  let resolved = resolvePoint(aim, elements, geo, runtime.elements, "button");
  if (resolved.kind === "point" && resolved.target && input.ref && !trace.length) {
    const prior = runtime.elements.find((element) => sameRef(element.ref, input.ref ?? ""));
    if (prior && elementMoved(prior, resolved.target)) {
      return refuse(
        page,
        { ...runtime, elements, geometry: geo },
        targetRefusal("click", "moved", `${input.ref} "${prior.name}" moved since the last observation`),
        started,
      );
    }
  }
  if (resolved.kind === "point" && resolved.target?.offscreen) {
    for (
      let attempt = 0;
      attempt < 3 && resolved.kind === "point" && resolved.target?.offscreen;
      attempt += 1
    ) {
      const dy = resolved.target.y < 0 ? -500 : 600;
      await page.mouse.wheel(0, dy);
      trace.push(`scrolled ${dy}`);
      await page.waitForTimeout(40);
      elements = await readElements(page);
      resolved = resolvePoint(aim, elements, geo, runtime.elements, "button");
    }
  }
  if (resolved.kind === "refuse") {
    return refuse(page, { ...runtime, elements, geometry: geo }, resolved.refusal, started);
  }
  if (resolved.kind === "point" && resolved.target?.covered) {
    return refuse(
      page,
      { ...runtime, elements, geometry: geo },
      targetRefusal("click", "occluded", `${resolved.target.covered} covers "${resolved.target.name}"`),
      started,
    );
  }
  const before = screenFingerprint(page.url(), elements);
  const state = await readPageState(page);
  if (resolved.kind === "key") {
    await page.keyboard.press(resolved.key);
    return finish(
      page,
      { ...runtime, elements, geometry: geo },
      clickRequest(input),
      before,
      {
        ok: true,
        action: "key",
        key: resolved.key,
        fallback: "enter",
        reason: resolved.reason,
        ...(trace.length ? { trace } : {}),
        ...(input.plan ? { plan: input.plan } : {}),
      },
      started,
      state,
    );
  }
  if (resolved.kind === "miss") {
    const looked = await observe(page, { ...runtime, elements, geometry: geo }, true);
    return {
      runtime: looked.runtime,
      image: looked.image,
      result: {
        ok: false,
        action: "click",
        message: resolved.reason,
        elements: summarizeElements(looked.runtime.elements, looked.geo),
        coordinateSpace: "screenshot pixels",
        ...(trace.length ? { trace } : {}),
        ...(input.plan ? { plan: input.plan } : {}),
        durationMs: Math.round(performance.now() - started),
      },
    };
  }
  await clickAt(page, resolved.x, resolved.y, input.button ?? "left", input.clickCount ?? 1, hooks);
  trace.push(`clicked ${Math.round(resolved.x)},${Math.round(resolved.y)}`);
  return finish(
    page,
    { ...runtime, elements, geometry: geo },
    clickRequest(input),
    before,
    {
      action:
        input.clickCount === 2
          ? "double_click"
          : input.button === "right"
            ? "right_click"
            : "click",
      reason: resolved.reason,
      ...(resolved.target
        ? {
            target: {
              ref: resolved.target.ref,
              role: resolved.target.role,
              name: resolved.target.name,
              iconOnly: resolved.target.iconOnly,
            },
          }
        : {}),
      css: { x: Math.round(resolved.x), y: Math.round(resolved.y) },
      ...(trace.length ? { trace } : {}),
      ...(input.plan ? { plan: input.plan } : {}),
    },
    started,
    state,
  );
}

function elementMoved(prior: TargetElement, now: TargetElement): boolean {
  if (prior.docX === undefined || prior.docY === undefined) return false;
  if (now.docX === undefined || now.docY === undefined) return false;
  return boxMoved(
    { x: prior.docX, y: prior.docY, width: prior.width, height: prior.height },
    { x: now.docX, y: now.docY, width: now.width, height: now.height },
  );
}

/** No input was sent; hand back a fresh observation. */
async function refuse(
  page: Page,
  runtime: ComputerRuntime,
  refusal: Record<string, unknown>,
  started: number,
): Promise<ComputerOutcome> {
  const looked = await observe(page, runtime, true);
  return {
    runtime: looked.runtime,
    image: looked.image,
    result: {
      ...refusal,
      url: looked.url,
      modality: "screenshot",
      elements: summarizeElements(looked.runtime.elements, looked.geo),
      coordinateSpace: "screenshot pixels",
      durationMs: Math.round(performance.now() - started),
    },
  };
}

export async function wheelScroll(
  page: Page,
  direction: "up" | "down",
  px: number | undefined,
): Promise<Record<string, unknown>> {
  const amount = Math.max(40, Math.min(1600, px ?? 480));
  const viewport = await viewportOf(page);
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  await page.mouse.wheel(0, direction === "down" ? amount : -amount);
  return { ok: true, direction, px: amount };
}

async function look(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  started: number,
): Promise<ComputerOutcome> {
  if (
    request.action === "screenshot" &&
    runtime.lastShotAt > 0 &&
    Date.now() - runtime.lastShotAt < 800 &&
    runtime.elements.length > 0 &&
    runtime.geometry &&
    runtime.lastImage
  ) {
    return {
      runtime,
      image: runtime.lastImage,
      result: {
        ok: true,
        action: "screenshot",
        cached: true,
        // A cache hit did not capture the screen again, so it must not claim verified.
        elements: summarizeElements(runtime.elements, runtime.geometry),
        message: "The screen was just captured. Use element mark/ref from the last screenshot.",
        progress: runtime.memory,
        report: formatProgress(runtime.memory, true),
        ...(runtime.plan ? { plan: runtime.plan } : {}),
        durationMs: Math.round(performance.now() - started),
      },
    };
  }
  const observed = await observe(page, runtime, true);
  const match = request.query ? findUniqueElement(observed.runtime.elements, request.query) : null;
  return {
    runtime: observed.runtime,
    image: observed.image,
    result: {
      ok: true,
      action: request.action,
      url: observed.url,
      elements: summarizeElements(observed.runtime.elements, observed.geo),
      ...(match
        ? {
            match: match.element
              ? {
                  ref: match.element.ref,
                  role: match.element.role,
                  name: match.element.name,
                  ...cssToImage(
                    match.element.x + match.element.width / 2,
                    match.element.y + match.element.height / 2,
                    observed.geo,
                  ),
                }
              : null,
            reason: match.reason,
            ...(match.fallback ? { fallback: match.fallback } : {}),
          }
        : {}),
      imageBytes: observed.imageBytes,
      viewport: { width: observed.geo.viewportWidth, height: observed.geo.viewportHeight },
      imageSize: { width: observed.geo.imageWidth, height: observed.geo.imageHeight },
      deviceScaleFactor: observed.geo.deviceScaleFactor,
      coordinateSpace: "screenshot pixels",
      ...(request.plan ? { plan: request.plan } : {}),
      durationMs: Math.round(performance.now() - started),
    },
  };
}

async function pressKey(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  started: number,
): Promise<ComputerOutcome> {
  const key = normalizeKey(request.key);
  if (!key) {
    return {
      runtime,
      result: {
        ok: false,
        action: "key",
        message: "Use a key such as Enter, Tab, Escape, or Control+Enter",
      },
    };
  }
  if (/^(Control|Meta)\+[tT]$/.test(key)) {
    return {
      runtime,
      result: {
        ok: false,
        action: "key",
        key,
        message:
          "Browser shortcuts like Control+t do not open tabs here. Call Computer action new_tab (optionally with url), or navigate with url on the current tab.",
      },
    };
  }
  const before = screenFingerprint(page.url(), await readElements(page));
  const state = await readPageState(page);
  await page.keyboard.press(key);
  return finish(page, runtime, request, before, { action: "key", key }, started, state);
}

async function typeText(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const text = request.text ?? "";
  if (!text) return { runtime, result: { ok: false, action: "type", message: "text is required" } };
  const wall = credentialWall(page.url(), runtime.elements, `${request.query ?? ""} ${text}`);
  if (wall) {
    return {
      runtime,
      result: { ok: false, askUser: true, action: "type", message: wall, pausedForUser: true },
    };
  }
  await dismissBlocker(page, hooks, request.query, request.ref);
  await waitForQuiet(page);
  const elements = await readElements(page);
  const geo = geometryOf(runtime, await viewportOf(page));
  const before = screenFingerprint(page.url(), elements);
  const state = await readPageState(page);
  const interpreted = request.query && !hooks.pinned ? interpretClickSelector(request.query) : {};
  const picked = interpreted.selector ? await uniqueSelector(page, interpreted.selector) : null;
  if (interpreted.selector && picked && (picked.kind !== "none" || /^[#.[]/.test(interpreted.selector))) {
    if (picked.kind === "ambiguous") {
      return refuse(
        page,
        { ...runtime, elements, geometry: geo },
        targetRefusal("type", "ambiguous", `${picked.count} elements match ${interpreted.selector}`),
        started,
      );
    }
    const box =
      picked.kind === "unique"
        ? await picked.locator.boundingBox({ timeout: 800 }).catch(() => null)
        : null;
    if (!box) {
      return {
        runtime: { ...runtime, elements, geometry: geo },
        result: {
          ok: false,
          action: "type",
          inputIssued: false,
          verified: false,
          message: `No visible field matches ${interpreted.selector}`,
        },
      };
    }
    await clickAt(page, box.x + box.width / 2, box.y + box.height / 2, "left", 1, hooks);
  } else if (request.ref || request.query || (request.x !== undefined && request.y !== undefined)) {
    const resolved = resolvePoint(
      { ...request, query: interpreted.query ?? request.query, pinned: hooks.pinned },
      elements,
      geo,
      runtime.elements,
      "field",
    );
    if (resolved.kind === "refuse") {
      return refuse(page, { ...runtime, elements, geometry: geo }, resolved.refusal, started);
    }
    if (resolved.kind === "point" && resolved.target?.covered) {
      return refuse(
        page,
        { ...runtime, elements, geometry: geo },
        targetRefusal("type", "occluded", `${resolved.target.covered} covers "${resolved.target.name}"`),
        started,
      );
    }
    if (resolved.kind === "miss") {
      const looked = await observe(page, { ...runtime, elements, geometry: geo }, true);
      return {
        runtime: looked.runtime,
        image: looked.image,
        result: {
          ok: false,
          action: "type",
          message: resolved.reason,
          elements: summarizeElements(looked.runtime.elements, looked.geo),
          coordinateSpace: "screenshot pixels",
          durationMs: Math.round(performance.now() - started),
        },
      };
    }
    if (resolved.kind === "point") await clickAt(page, resolved.x, resolved.y, "left", 1, hooks);
    if (resolved.kind === "key") await page.keyboard.press(resolved.key);
  }
  const typed = text.slice(0, 8000);
  await insertText(page, typed);
  // Check before Enter: a chat composer clears itself on submit.
  const landed = await textLanded(page, typed);
  if (landed && request.submit) await page.keyboard.press("Enter");
  if (!landed) {
    return {
      runtime: { ...runtime, elements, geometry: geo },
      result: {
        ok: false,
        action: "type",
        inputIssued: true,
        verified: false,
        message:
          "The text did not land in the focused field. Click the field by its label and type again.",
        typedCharacters: typed.length,
        elements: summarizeElements(elements, geo),
        coordinateSpace: "screenshot pixels",
        durationMs: Math.round(performance.now() - started),
      },
    };
  }
  return finish(
    page,
    { ...runtime, elements, geometry: geo },
    request,
    before,
    {
      action: "type",
      typedCharacters: Math.min(text.length, 8000),
      pasted: shouldPaste(text),
      submit: Boolean(request.submit),
      readback: true,
    },
    started,
    state,
  );
}

async function scrollWheel(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const amount = Math.max(40, Math.min(1600, request.delta ?? 480));
  const direction = request.direction ?? "down";
  const viewport = await viewportOf(page);
  const geo = geometryOf(runtime, viewport);
  const point =
    request.x !== undefined && request.y !== undefined
      ? imageToCss(request.x, request.y, geo)
      : await scrollAim(page, viewport);
  const before = screenFingerprint(page.url(), await readElements(page));
  const state = await readPageState(page);
  await pointerTo(page, point.x, point.y, hooks);
  const dx = direction === "left" ? -amount : direction === "right" ? amount : 0;
  const dy = direction === "up" ? -amount : direction === "down" ? amount : 0;
  await page.mouse.wheel(dx, dy);
  return finish(
    page,
    { ...runtime, geometry: geo },
    request,
    before,
    { action: "scroll", direction, px: amount },
    started,
    state,
  );
}

/** Aim at the largest scroll pane when the viewport center cannot scroll. */
async function scrollAim(
  page: Page,
  viewport: { width: number; height: number },
): Promise<{ x: number; y: number }> {
  const center = { x: viewport.width / 2, y: viewport.height / 2 };
  return page
    .evaluate((fallback) => {
      const root = document.scrollingElement ?? document.documentElement;
      if (root.scrollHeight > innerHeight + 24) return fallback;
      const scrollable = (el: Element) =>
        el.scrollHeight > el.clientHeight + 24 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY);
      for (let el = document.elementFromPoint(fallback.x, fallback.y); el; el = el.parentElement) {
        if (el !== root && scrollable(el)) return fallback;
      }
      let best: { x: number; y: number; area: number } | null = null;
      for (const el of Array.from(document.body?.querySelectorAll("*") ?? []).slice(0, 4_000)) {
        if (!scrollable(el)) continue;
        const rect = el.getBoundingClientRect();
        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        const width = Math.min(innerWidth, rect.right) - left;
        const height = Math.min(innerHeight, rect.bottom) - top;
        if (width <= 0 || height <= 0) continue;
        if (!best || width * height > best.area) {
          best = { x: left + width / 2, y: top + height / 2, area: width * height };
        }
      }
      return best ? { x: best.x, y: best.y } : fallback;
    }, center)
    .catch(() => center);
}

async function dragPointer(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const viewport = await viewportOf(page);
  const geo = geometryOf(runtime, viewport);
  if (request.query && request.text) {
    const source = await uniqueTextLocator(page, request.query);
    const target = await uniqueTextLocator(page, request.text);
    for (const [label, pick] of [
      [request.query, source],
      [request.text, target],
    ] as const) {
      if (pick.kind === "ambiguous") {
        return refuse(
          page,
          { ...runtime, geometry: geo },
          targetRefusal("drag", "ambiguous", `${pick.count} elements match "${label}"`),
          started,
        );
      }
    }
    if (source.kind === "unique" && target.kind === "unique") {
      const before = screenFingerprint(page.url(), await readElements(page));
      const state = await readPageState(page);
      const dropped = await source.locator
        .dragTo(target.locator, { timeout: 2_000 })
        .then(() => true)
        .catch(() => false);
      if (dropped) {
        return finish(
          page,
          { ...runtime, geometry: geo },
          request,
          before,
          { action: "drag", via: "dom", from: request.query, to: request.text },
          started,
          state,
        );
      }
    }
  }
  if (
    request.x === undefined ||
    request.y === undefined ||
    request.toX === undefined ||
    request.toY === undefined
  ) {
    return {
      runtime,
      result: {
        ok: false,
        action: "drag",
        message: "drag requires x, y, toX, and toY in screenshot pixels",
      },
    };
  }
  const from = imageToCss(request.x, request.y, geo);
  const to = imageToCss(request.toX, request.toY, geo);
  const before = screenFingerprint(page.url(), await readElements(page));
  const state = await readPageState(page);
  const sourceName = await nameAt(page, from.x, from.y);
  const destinationBefore = sourceName ? await nameAt(page, to.x, to.y) : "";
  await pointerTo(page, from.x, from.y, hooks);
  await page.mouse.down();
  try {
    await page.mouse.move(to.x, to.y, { steps: 12 });
  } finally {
    await page.mouse.up();
  }
  hooks.movePointer?.(to);
  const arrived = sourceName ? await nameAt(page, to.x, to.y) : "";
  return finish(
    page,
    { ...runtime, geometry: geo },
    request,
    before,
    {
      action: "drag",
      from: roundPoint(from),
      to: roundPoint(to),
      ...(sourceName && arrived.includes(sourceName) && !destinationBefore.includes(sourceName)
        ? { readback: true }
        : {}),
    },
    started,
    state,
  );
}

async function nameAt(page: Page, x: number, y: number): Promise<string> {
  return page
    .evaluate(
      (point) => {
        const node = document.elementFromPoint(point.x, point.y) as HTMLElement | null;
        if (!node || node === document.body || node === document.documentElement) return "";
        return (node.getAttribute("aria-label") || node.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80);
      },
      { x, y },
    )
    .catch(() => "");
}

async function hoverPointer(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const viewport = await viewportOf(page);
  const geo = geometryOf(runtime, viewport);
  const elements = await readElements(page);
  const resolved = resolvePoint(
    { ...request, pinned: hooks.pinned },
    elements,
    geo,
    runtime.elements,
    "button",
  );
  if (resolved.kind === "refuse") {
    return refuse(page, { ...runtime, elements, geometry: geo }, resolved.refusal, started);
  }
  const before = screenFingerprint(page.url(), elements);
  const state = await readPageState(page);
  if (resolved.kind === "point") {
    await pointerTo(page, resolved.x, resolved.y, hooks);
    await page.mouse.move(resolved.x, resolved.y);
    return finish(
      page,
      { ...runtime, geometry: geo },
      request,
      before,
      { action: "hover", ...roundPoint({ x: resolved.x, y: resolved.y }) },
      started,
      state,
    );
  }
  if (request.query) {
    const picked = await uniqueTextLocator(page, request.query);
    if (picked.kind === "ambiguous") {
      return refuse(
        page,
        { ...runtime, elements, geometry: geo },
        targetRefusal("hover", "ambiguous", `${picked.count} elements match "${request.query}"`),
        started,
      );
    }
    if (picked.kind === "none") {
      return {
        runtime,
        result: { ok: false, action: "hover", inputIssued: false, message: `Nothing visible matches "${request.query}"` },
      };
    }
    await picked.locator.hover({ timeout: 2_000 });
    return finish(
      page,
      { ...runtime, geometry: geo },
      request,
      before,
      { action: "hover", query: request.query },
      started,
      state,
    );
  }
  return {
    runtime,
    result: { ok: false, action: "hover", message: "hover requires a ref, query, or x/y" },
  };
}

async function movePointer(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  hooks: ComputerHooks,
  started: number,
): Promise<ComputerOutcome> {
  const viewport = await viewportOf(page);
  const geo = geometryOf(runtime, viewport);
  const elements = await readElements(page);
  const resolved = resolvePoint(
    { ...request, pinned: hooks.pinned },
    elements,
    geo,
    runtime.elements,
    "button",
  );
  if (resolved.kind === "refuse") {
    return refuse(page, { ...runtime, elements, geometry: geo }, resolved.refusal, started);
  }
  if (resolved.kind !== "point") {
    return {
      runtime,
      result: { ok: false, action: "move", message: "move requires a ref, query, or x/y" },
    };
  }
  await pointerTo(page, resolved.x, resolved.y, hooks);
  const imagePoint = cssToImage(resolved.x, resolved.y, geo);
  return {
    runtime: { ...runtime, elements, geometry: geo },
    result: {
      ok: true,
      action: "move",
      x: imagePoint.x,
      y: imagePoint.y,
      reason: resolved.reason,
      coordinateSpace: "screenshot pixels",
      ...(request.plan ? { plan: request.plan } : {}),
      durationMs: Math.round(performance.now() - started),
    },
  };
}

function planUpdate(request: ComputerRequest, runtime: ComputerRuntime): ComputerOutcome {
  const plan = (request.plan ?? "").trim().slice(0, 400);
  if (!plan) {
    return { runtime, result: { ok: false, action: "plan", message: "plan text is required" } };
  }
  if (runtime.plan.trim() && runtime.plan.trim() === plan) {
    return {
      runtime,
      result: {
        ok: true,
        action: "plan",
        plan: runtime.plan,
        verified: false,
        hint: "Plan already stored. Act next (navigate/snapshot/click).",
        progress: runtime.memory,
        report: formatProgress(runtime.memory ?? emptyMemory(), false),
      },
    };
  }
  const memory = rememberPlan(runtime.memory ?? emptyMemory(), plan);
  return {
    runtime: { ...runtime, plan, memory },
    result: {
      ok: true,
      action: "plan",
      plan,
      verified: false,
      hint: "Plan stored. Act next — do not call plan again until you have tried a step.",
      progress: memory,
      report: formatProgress(memory, false),
    },
  };
}

async function finish(
  page: Page,
  runtime: ComputerRuntime,
  request: ComputerRequest,
  before: string,
  result: Record<string, unknown>,
  started: number,
  stateBefore: PageState | null = null,
): Promise<ComputerOutcome> {
  await waitForDomChange(page, 420);
  let observed = await observe(page, runtime, true);
  const fingerprint = screenFingerprint(observed.url, observed.runtime.elements);
  const stateAfter = await readPageState(page);
  const action = typeof result.action === "string" ? result.action : request.action;
  let effect = stateEffect(stateBefore, stateAfter, action);
  const visualOnly =
    runtime.lastVisual !== "" && observed.visual !== "" && runtime.lastVisual !== observed.visual;
  if (result.readback === true && effect.status !== "verified") {
    effect = { status: "verified", detail: "read back the intended value" };
  } else if (effect.status === "none" && action !== "scroll" && before !== fingerprint) {
    const layout = layoutEffect(before, fingerprint);
    if (layout) effect = { status: "verified", detail: layout };
  }
  if (effect.status === "none" && visualOnly) {
    effect = { status: "unknown", detail: "only pixels changed; no page state confirmed the effect" };
  }
  const changed = effect.status === "verified";
  const signature = actionSignature(request);
  // A repeat that changed the screen (ArrowDown in a list) starts a fresh count.
  const stuck = noteStuck(observed.runtime.stuck, signature, fingerprint, changed);
  observed.runtime.stuck = stuck.state;
  let expected = true;
  if (request.expect) expected = await expectInPage(page, request.expect);
  const user = needsUser(
    observed.url,
    observed.runtime.elements.map((element) => element.name),
  );
  const recovery = chooseRecovery(stuck.state.repeats, user);
  const noopLoop =
    stuck.stuck &&
    !(request.expect && expected) &&
    request.action !== "move" &&
    request.action !== "plan";
  const clickLike =
    request.action === "click" ||
    request.action === "double_click" ||
    request.action === "right_click";
  const alternate = !changed
    ? alternateTarget(
        observed.runtime.elements,
        request.ref,
        typeof result.target === "object" && result.target
          ? String((result.target as { name?: unknown }).name ?? "")
          : request.query,
      )
    : null;
  const alternatePayload = alternate
    ? {
        ref: alternate.ref,
        name: alternate.name,
        mark: markNumber(alternate.ref),
      }
    : null;
  const nextAction = noopLoop
    ? nextActionFromStuck({
        repeats: stuck.state.repeats,
        alternate: clickLike ? alternatePayload : null,
        recoveryKind: recovery.kind,
      })
    : undefined;
  const taken: string[] = [];
  const auto = noopLoop && !user ? autoRecoveryFromNextAction(nextAction) : null;
  if (auto?.kind === "scroll") {
    await page.mouse.wheel(0, auto.delta).catch(() => {});
    taken.push("scrolled");
  } else if (auto?.kind === "tab") {
    await page.keyboard.press("Tab").catch(() => {});
    taken.push("pressed Tab");
  }
  if (request.expect && !expected && !noopLoop && !user) {
    taken.push("waited");
    expected = await waitForExpectation(page, request.expect, 1_500);
    if (!expected) {
      await page.mouse.wheel(0, 480).catch(() => {});
      taken.push("scrolled");
      expected = await waitForExpectation(page, request.expect, 800);
    }
  }
  // On any stuck no-op, re-observe with ChatGPT-style dots so the model can retarget.
  if (noopLoop && !user) {
    await paintMarksForShot(page, markBoxesFromElements(observed.runtime.elements));
    observed = await observe(page, observed.runtime, true);
    taken.push(taken.length ? "marks" : "rescreenshot_with_marks");
  } else if (taken.length) {
    observed = await observe(page, observed.runtime, true);
  }
  if (taken.length) {
    // Keep the count; the next identical try is compared with the page recovery left.
    observed.runtime.stuck = rebaseStuck(
      observed.runtime.stuck,
      screenFingerprint(observed.url, observed.runtime.elements),
    );
  }
  const recoveryTaken = taken.join("+");
  const expectation = request.expect
    ? expected
      ? `Saw "${request.expect}".`
      : `Did not see "${request.expect}".`
    : "";
  const verified = request.expect
    ? expected
    : changed || request.action === "move" || request.action === "plan";
  if (request.expect) {
    effect = expected
      ? { status: "verified", detail: `saw "${request.expect}"` }
      : { status: changed ? "unexpected" : "none", detail: `did not see "${request.expect}"` };
  }
  const dialogOpened = Boolean(stateBefore && stateAfter && stateAfter.dialogs > stateBefore.dialogs);
  const plan = (request.plan ?? observed.runtime.plan).trim();
  if (plan) observed.runtime.plan = plan.slice(0, 400);
  const detail = request.query || request.url || request.key || request.ref || "";
  observed.runtime.memory = noteProgress(observed.runtime.memory ?? emptyMemory(), {
    action: request.action,
    detail,
    verified: verified && !noopLoop,
    evidence:
      expectation || (changed ? `${request.action} changed the screen` : "screen looked unchanged"),
  });
  return {
    runtime: observed.runtime,
    image: observed.image,
    result: {
      // Identical no-op repeats must not look like success — force a strategy change.
      ok: !noopLoop,
      ...result,
      ...(noopLoop ? { ok: false } : {}),
      url: observed.url,
      changed,
      verified: verified && !noopLoop,
      inputIssued: true,
      observedEffect: effect,
      ...(dialogOpened ? { dialogOpened: true } : {}),
      recovery: recovery.kind,
      elements: summarizeElements(observed.runtime.elements, observed.geo),
      imageBytes: observed.imageBytes,
      viewport: { width: observed.geo.viewportWidth, height: observed.geo.viewportHeight },
      imageSize: { width: observed.geo.imageWidth, height: observed.geo.imageHeight },
      deviceScaleFactor: observed.geo.deviceScaleFactor,
      coordinateSpace: "screenshot pixels",
      ...(observed.runtime.plan ? { plan: observed.runtime.plan } : {}),
      progress: observed.runtime.memory,
      report: formatProgress(observed.runtime.memory, verified && !noopLoop),
      ...(expectation ? { expectation } : {}),
      ...(user ? { askUser: true } : {}),
      ...(recoveryTaken ? { recoveryTaken } : {}),
      ...(alternatePayload ? { alternate: alternatePayload } : {}),
      ...(noopLoop
        ? {
            blockedSignature: signature,
            nextAction,
            repeats: stuck.state.repeats,
            message: "Repeated action did not change the screen. Use nextAction; do not repeat blockedSignature.",
          }
        : {}),
      hint:
        user ??
        (!expected && expectation
          ? expectation
          : noopLoop
            ? `Do not repeat ${signature}. ${recovery.hint}`
            : recovery.hint),
      durationMs: Math.round(performance.now() - started),
    },
  };
}

/** Controls appearing, disappearing, or changing state count; a repaint does not. */
function layoutEffect(before: string, after: string): string | null {
  const rows = (print: string) =>
    (print.split("\n")[2] ?? "")
      .split("|")
      .filter(Boolean)
      .map((row) => {
        const parts = row.split(":");
        return { name: parts.slice(0, -6).join(":"), state: parts.slice(-2).join(":") };
      });
  const was = rows(before);
  const now = rows(after);
  const names = (list: typeof was) => list.map((row) => row.name).join("|");
  if (names(was) !== names(now)) return "controls appeared or disappeared";
  if (was.some((row, index) => row.state !== now[index]?.state)) return "control state changed";
  return null;
}

async function observe(
  page: Page,
  runtime: ComputerRuntime,
  withImage: boolean,
): Promise<Observed> {
  const elements = await readElements(page);
  const viewport = await viewportOf(page);
  let image: ModelImage | undefined;
  let imageBytes = 0;
  let imageWidth = viewport.width;
  let imageHeight = viewport.height;
  let visual = runtime.lastVisual;
  if (withImage) {
    // ChatGPT-dots: paint @eN badges onto the screenshot the model (and VNC watch) sees.
    const source = markSources.get(page);
    const boxes = source
      ? await source(page).catch(() => [])
      : markBoxesFromElements(elements);
    if (boxes.length) await paintMarksForShot(page, boxes);
    else await clearMarkOverlay(page);
    const shot = await captureJpeg(page);
    image = { mediaType: "image/jpeg", data: shot.data };
    imageBytes = shot.bytes;
    visual = shot.hash;
    imageWidth = shot.width;
    imageHeight = shot.height;
  }
  const geo: ScreenGeometry = {
    imageWidth,
    imageHeight,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    deviceScaleFactor: viewport.deviceScaleFactor,
  };
  return {
    runtime: {
      ...runtime,
      elements,
      geometry: geo,
      lastShotAt: withImage ? Date.now() : runtime.lastShotAt,
      lastVisual: visual,
      ...(image ? { lastImage: image } : {}),
    },
    geo,
    url: page.url(),
    image,
    imageBytes,
    visual,
  };
}

function geometryOf(
  runtime: ComputerRuntime,
  viewport: { width: number; height: number; deviceScaleFactor: number },
): ScreenGeometry {
  return (
    runtime.geometry ?? {
      imageWidth: viewport.width,
      imageHeight: viewport.height,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      deviceScaleFactor: viewport.deviceScaleFactor,
    }
  );
}

function resolvePoint(
  request: {
    ref?: string;
    query?: string;
    x?: number;
    y?: number;
    role?: string;
    scope?: string;
    action?: string;
    pinned?: boolean;
  },
  elements: TargetElement[],
  geo: ScreenGeometry,
  previous: TargetElement[] = [],
  prefer: "button" | "field" = "button",
):
  | { kind: "point"; x: number; y: number; target?: TargetElement; reason: string }
  | { kind: "key"; key: "Enter"; reason: string }
  | { kind: "refuse"; refusal: Record<string, unknown> }
  | { kind: "miss"; reason: string } {
  const action = request.action ?? (prefer === "field" ? "type" : "click");
  if (request.pinned && request.x !== undefined && request.y !== undefined) {
    return { kind: "point", ...imageToCss(request.x, request.y, geo), reason: "accessibility ref box" };
  }
  if (request.ref) {
    const ref = request.ref;
    const prior = previous.find((element) => sameRef(element.ref, ref));
    if (prior) {
      const key = elementKey(prior);
      const twins = elements.filter((element) => elementKey(element) === key && !element.disabled);
      const wasTwins = previous.filter((element) => elementKey(element) === key && !element.disabled);
      if (twins.length > 1 || (wasTwins.length > 1 && twins.length !== wasTwins.length)) {
        const sameSpot = twins.find((element) => sameRef(element.ref, ref) && !elementMoved(prior, element));
        if (!sameSpot || twins.length !== wasTwins.length) {
          return {
            kind: "refuse",
            refusal: targetRefusal(action, "ambiguous", `${ref} "${prior.name}" has duplicates`, twins),
          };
        }
        return {
          kind: "point",
          x: sameSpot.x + sameSpot.width / 2,
          y: sameSpot.y + sameSpot.height / 2,
          target: sameSpot,
          reason: "element ref",
        };
      }
      if (!twins.length && !request.query && request.x === undefined) {
        return {
          kind: "refuse",
          refusal: targetRefusal(action, "stale", `${ref} "${prior.name}" is no longer on the page`),
        };
      }
      if (twins[0] && action !== "click" && elementMoved(prior, twins[0])) {
        return {
          kind: "refuse",
          refusal: targetRefusal(action, "moved", `${ref} "${prior.name}" moved since the last observation`),
        };
      }
      if (!twins.length) {
        return resolvePoint({ ...request, ref: undefined }, elements, geo, previous, prefer);
      }
    }
    const found = resolveElement(elements, previous, request.ref);
    if (found) {
      return {
        kind: "point",
        x: found.x + found.width / 2,
        y: found.y + found.height / 2,
        target: found,
        reason: "element ref",
      };
    }
  }
  if (request.query) {
    const found = findUniqueElement(elements, request.query, {
      action: prefer === "field" ? "type" : action,
      ...(request.role ? { role: request.role } : {}),
      ...(request.scope ? { scope: request.scope } : {}),
    });
    if (found.ambiguous) {
      return { kind: "refuse", refusal: targetRefusal(action, "ambiguous", found.reason, found.ambiguous) };
    }
    if (found.element) {
      return {
        kind: "point",
        x: found.element.x + found.element.width / 2,
        y: found.element.y + found.element.height / 2,
        target: found.element,
        reason: found.reason,
      };
    }
    if (request.x !== undefined && request.y !== undefined) {
      const css = imageToCss(request.x, request.y, geo);
      return { kind: "point", ...css, reason: "screenshot coordinates after the query missed" };
    }
    if (found.fallback === "enter") {
      return { kind: "key", key: "Enter", reason: `${found.reason}. Pressed Enter.` };
    }
    return { kind: "miss", reason: found.reason };
  }
  if (request.x !== undefined && request.y !== undefined) {
    const css = imageToCss(request.x, request.y, geo);
    return { kind: "point", ...css, reason: "screenshot coordinates" };
  }
  return {
    kind: "miss",
    reason: "Pass an element ref, a query such as send, or screenshot x and y",
  };
}

async function clickAt(
  page: Page,
  x: number,
  y: number,
  button: "left" | "right",
  clickCount: number,
  hooks: ComputerHooks,
): Promise<void> {
  await pointerTo(page, x, y, hooks);
  await page.mouse.click(x, y, { button, clickCount, delay: clickCount > 1 ? 40 : 15 });
}

async function pointerTo(page: Page, x: number, y: number, hooks: ComputerHooks): Promise<void> {
  await page.mouse.move(x, y, { steps: 8 });
  hooks.movePointer?.({ x, y });
  await paintCursor(page, x, y);
}

async function viewportOf(
  page: Page,
): Promise<{ width: number; height: number; deviceScaleFactor: number }> {
  return page.evaluate(() => ({
    width: Math.max(1, window.innerWidth),
    height: Math.max(1, window.innerHeight),
    deviceScaleFactor: window.devicePixelRatio || 1,
  }));
}

async function captureJpeg(
  page: Page,
): Promise<{ data: string; width: number; height: number; bytes: number; hash: string }> {
  const style = "#__agentos_cursor{display:none !important}";
  let quality = 40;
  let buffer = await page.screenshot({
    type: "jpeg",
    quality,
    scale: "css",
    timeout: 5_000,
    style,
  });
  const lower = nextJpegQuality(buffer.length, quality);
  if (lower) {
    quality = lower;
    buffer = await page.screenshot({
      type: "jpeg",
      quality,
      scale: "css",
      timeout: 5_000,
      style,
    });
  }
  const parsed = jpegSize(buffer);
  return {
    data: buffer.toString("base64"),
    width: parsed?.width ?? 0,
    height: parsed?.height ?? 0,
    bytes: buffer.length,
    hash: visualHash(buffer),
  };
}

async function readElements(page: Page): Promise<TargetElement[]> {
  const raw = await page.evaluate((): RawElement[] => {
    const selector = [
      "a",
      "button",
      "input",
      "textarea",
      "select",
      "summary",
      "[role='button']",
      "[role='link']",
      "[role='textbox']",
      "[role='searchbox']",
      "[role='combobox']",
      "[role='tab']",
      "[role='checkbox']",
      "[role='radio']",
      "[role='switch']",
      "[role='menuitem']",
      "[role='option']",
      "[role='slider']",
      "[role='dialog']",
      "[contenteditable]",
    ].join(",");
    const found: RawElement[] = [];
    const labelText = (node: HTMLElement): string => {
      const chunks: string[] = [];
      if (
        node instanceof HTMLInputElement ||
        node instanceof HTMLTextAreaElement ||
        node instanceof HTMLSelectElement
      ) {
        const labels = node.labels;
        if (labels) {
          for (let index = 0; index < labels.length; index += 1) {
            const label = labels[index];
            if (label) chunks.push(label.innerText || "");
          }
        }
      }
      if (!chunks.length) {
        const wrapped = node.closest("label");
        if (wrapped && wrapped !== node) chunks.push(wrapped.innerText || "");
      }
      let text = chunks.join(" ").replace(/\s+/g, " ").trim();
      const value =
        node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement ? node.value : "";
      if (value)
        text = text
          .replace(new RegExp(`\\s*${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), "")
          .trim();
      return text;
    };
    const visibleName = (node: HTMLElement): string => {
      const byId = node.getAttribute("aria-labelledby");
      if (byId) {
        const parts: string[] = [];
        for (let index = 0; index < byId.split(/\s+/).length; index += 1) {
          const id = byId.split(/\s+/)[index];
          if (!id) continue;
          const label = document.getElementById(id);
          const text = (label?.innerText || label?.textContent || "").replace(/\s+/g, " ").trim();
          if (text) parts.push(text);
        }
        if (parts.length) return parts.join(" ").slice(0, 80);
      }
      const aria = node.getAttribute("aria-label")?.trim();
      if (aria) return aria.slice(0, 80);
      const fromLabel = labelText(node);
      if (fromLabel) return fromLabel.slice(0, 80);
      const titled =
        node.getAttribute("title") ||
        node.getAttribute("placeholder") ||
        node.getAttribute("alt") ||
        "";
      if (titled.trim()) return titled.trim().slice(0, 80);
      const field = node.getAttribute("name");
      if (
        field &&
        (node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement)
      ) {
        return field.replace(/[-_]/g, " ").slice(0, 80);
      }
      return (node.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80);
    };
    const push = (node: HTMLElement) => {
      if (node.id === "__agentos_cursor" || found.length >= 100) return;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return;
      const rect = node.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      const offscreen =
        rect.bottom < 0 || rect.right < 0 || rect.top > innerHeight || rect.left > innerWidth;
      if (offscreen && (rect.top > innerHeight + 3000 || rect.bottom < -3000)) return;
      const tag = node.tagName.toLowerCase();
      const explicit = node.getAttribute("role");
      const inputType = (node.getAttribute("type") || "text").toLowerCase();
      const editable = node.getAttribute("contenteditable");
      const role =
        explicit ||
        (tag === "a"
          ? "link"
          : tag === "button" ||
              (tag === "input" && ["button", "submit", "reset"].includes(inputType))
            ? "button"
            : tag === "textarea" || (editable !== null && editable !== "false")
              ? "textbox"
              : tag === "select"
                ? "combobox"
                : tag === "input"
                  ? "textbox"
                  : tag);
      let overlay = explicit === "dialog" || node.getAttribute("aria-modal") === "true";
      if (!overlay) {
        let parent = node.parentElement;
        while (parent) {
          const parentRole = parent.getAttribute("role");
          if (parentRole === "dialog" || parent.getAttribute("aria-modal") === "true") {
            overlay = true;
            break;
          }
          const parentStyle = getComputedStyle(parent);
          const box = parent.getBoundingClientRect();
          if (
            (parentStyle.position === "fixed" || parentStyle.position === "sticky") &&
            box.width * box.height > innerWidth * innerHeight * 0.25
          ) {
            overlay = true;
            break;
          }
          parent = parent.parentElement;
        }
      }
      const text = (node.innerText || "").replace(/\s+/g, " ").trim();
      const name = visibleName(node);
      let target = tag;
      if (node.id) target = `#${CSS.escape(node.id)}`;
      else if (node.getAttribute("data-testid"))
        target = `[data-testid="${CSS.escape(node.getAttribute("data-testid") || "")}"]`;
      else if (node.getAttribute("aria-label"))
        target = `${tag}[aria-label="${CSS.escape(node.getAttribute("aria-label") || "")}"]`;
      else if (node.getAttribute("name"))
        target = `${tag}[name="${CSS.escape(node.getAttribute("name") || "")}"]`;
      const state = node.getAttribute("aria-checked") || node.getAttribute("aria-pressed") || "";
      const holder = node.parentElement?.closest(
        "tr, [role='row'], li, [role='listitem'], article, dialog, [role='dialog'], [role='alertdialog'], form, fieldset, section, [role='region']",
      ) as HTMLElement | null | undefined;
      const context = holder
        ? `${holder.getAttribute("aria-label") ?? ""} ${holder.innerText || ""}`.replace(/\s+/g, " ").trim().slice(0, 300)
        : "";
      let docX = rect.x;
      let docY = rect.y;
      let fixed = style.position === "fixed";
      for (let up = node.parentElement; up && up !== document.body && !fixed; up = up.parentElement) {
        docX += up.scrollLeft;
        docY += up.scrollTop;
        if (getComputedStyle(up).position === "fixed") fixed = true;
      }
      if (!fixed) {
        docX += scrollX;
        docY += scrollY;
      }
      let covered = "";
      if (!offscreen) {
        const cx = Math.min(innerWidth - 1, Math.max(0, rect.x + rect.width / 2));
        const cy = Math.min(innerHeight - 1, Math.max(0, rect.y + rect.height / 2));
        let clipped = false;
        for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) {
          if (up.scrollHeight <= up.clientHeight + 1 && up.scrollWidth <= up.clientWidth + 1) continue;
          const pane = up.getBoundingClientRect();
          if (cx < pane.left || cx > pane.right || cy < pane.top || cy > pane.bottom) {
            clipped = true;
            break;
          }
        }
        const root = node.getRootNode() as Document | ShadowRoot;
        const hit = root.elementFromPoint?.(cx, cy) ?? null;
        if (
          hit &&
          !clipped &&
          !node.contains(hit) &&
          !hit.contains(node) &&
          !(hit instanceof HTMLLabelElement && hit.control === node) &&
          !hit.closest("#__kitty_marks, #__agentos_marks") &&
          style.pointerEvents !== "none" &&
          !Array.from(node.getClientRects()).some((part) => {
            const inner = root.elementFromPoint(part.x + part.width / 2, part.y + part.height / 2);
            return Boolean(inner && (node.contains(inner) || inner.contains(node)));
          })
        ) {
          covered =
            (hit.getAttribute("aria-label") || hit.textContent || hit.tagName).replace(/\s+/g, " ").trim().slice(0, 60) ||
            "another element";
        }
      }
      found.push({
        docX,
        docY,
        ...(context ? { context } : {}),
        ...(covered ? { covered } : {}),
        role,
        name,
        selector: target.slice(0, 300),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        iconOnly: !text && Boolean(node.querySelector("svg, img")),
        disabled: node.hasAttribute("disabled") || node.getAttribute("aria-disabled") === "true",
        ...(overlay ? { overlay: true } : {}),
        ...(offscreen ? { offscreen: true } : {}),
        ...(state ? { state } : {}),
      });
    };
    const visit = (root: ParentNode, depth: number) => {
      if (depth > 3 || found.length >= 100) return;
      const nodes = root.querySelectorAll(selector);
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index];
        if (node instanceof HTMLElement) push(node);
      }
      const hosts = root.querySelectorAll("*");
      const cap = Math.min(hosts.length, 1500);
      for (let index = 0; index < cap; index += 1) {
        const host = hosts[index];
        if (host instanceof HTMLElement && host.shadowRoot) visit(host.shadowRoot, depth + 1);
      }
    };
    visit(document, 0);
    return found;
  });
  const framed = await readChildFrames(page);
  return [...raw, ...framed].map((element, index) => ({ ...element, ref: `e${index + 1}` }));
}

/** Chrome OOPIF frames hide their document from the parent page, so walk them separately. */
async function readChildFrames(page: Page): Promise<RawElement[]> {
  const extra: RawElement[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    try {
      const owner = await frame.frameElement();
      const box = await owner.boundingBox();
      if (!box) continue;
      const inner = await frame.evaluate((): RawElement[] => {
        const selector = "a, button, input, textarea, select, [role='button'], [role='link']";
        const found: RawElement[] = [];
        const nodes = document.querySelectorAll(selector);
        for (let index = 0; index < nodes.length && found.length < 40; index += 1) {
          const node = nodes[index];
          if (!(node instanceof HTMLElement)) continue;
          const rect = node.getBoundingClientRect();
          if (rect.width < 2 || rect.height < 2) continue;
          const name = (
            node.getAttribute("aria-label") ||
            node.innerText ||
            node.getAttribute("name") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80);
          const tag = node.tagName.toLowerCase();
          found.push({
            role: node.getAttribute("role") || tag,
            name,
            selector: node.id ? `#${CSS.escape(node.id)}` : tag,
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            iconOnly: !name,
            disabled: node.hasAttribute("disabled"),
          });
        }
        return found;
      });
      for (const item of inner) extra.push({ ...item, x: item.x + box.x, y: item.y + box.y });
    } catch {
      // A cross-origin frame has no DOM we can read.
    }
  }
  return extra;
}

async function zoom(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  started: number,
): Promise<ComputerOutcome> {
  if (request.x === undefined || request.y === undefined) {
    return { runtime, result: { ok: false, action: "zoom", message: "zoom requires x and y" } };
  }
  const viewport = await viewportOf(page);
  const geo = geometryOf(runtime, viewport);
  const css = imageToCss(request.x, request.y, geo);
  const clip = zoomClip(css.x, css.y, request.delta ?? 240, viewport);
  await clearMarkOverlay(page);
  const buffer = await page.screenshot({
    type: "jpeg",
    quality: 55,
    scale: "css",
    clip,
    timeout: 5_000,
    style: "#__agentos_cursor{display:none !important}",
  });
  const parsed = jpegSize(buffer);
  return {
    runtime: { ...runtime, lastShotAt: Date.now() },
    image: { mediaType: "image/jpeg", data: buffer.toString("base64") },
    result: {
      ok: true,
      action: "zoom",
      verified: true,
      origin: cssToImage(clip.x, clip.y, geo),
      clip,
      imageSize: { width: parsed?.width ?? clip.width, height: parsed?.height ?? clip.height },
      coordinateSpace: "crop pixels; add origin to map back to the full screenshot",
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      durationMs: Math.round(performance.now() - started),
    },
  };
}

async function waitQuiet(
  page: Page,
  request: ComputerRequest,
  runtime: ComputerRuntime,
  started: number,
): Promise<ComputerOutcome> {
  const quiet = await waitForQuiet(page, request.delta ?? 800);
  return {
    runtime,
    result: {
      ok: true,
      action: "wait",
      verified: true,
      waitedMs: quiet,
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      durationMs: Math.round(performance.now() - started),
    },
  };
}

/** Expect text anywhere in the URL, title, or rendered body text (not only the first screenful). */
async function expectInPage(page: Page, expect: string): Promise<boolean> {
  const needle = expect.trim().toLowerCase();
  if (!needle) return true;
  const blob = await page
    .evaluate(
      () => `${location.href}\n${document.title}\n${(document.body?.innerText ?? "").slice(0, 200_000)}`,
    )
    .catch(() => page.url());
  return blob.toLowerCase().includes(needle);
}

async function waitForExpectation(page: Page, expect: string, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  for (;;) {
    if (await expectInPage(page, expect)) return true;
    if (Date.now() >= deadline) return false;
    await page.waitForTimeout(150).catch(() => {});
  }
}

async function waitForDomChange(page: Page, maxMs: number): Promise<number> {
  const started = Date.now();
  const sample = () =>
    page
      .evaluate(() => `${location.href}\n${(document.body?.innerText ?? "").slice(0, 400)}`)
      .catch(() => "");
  const first = await sample();
  let last = first;
  let lastChange = Date.now();
  while (Date.now() - started < maxMs) {
    await page.waitForTimeout(40);
    const next = await sample();
    if (next !== last) {
      last = next;
      lastChange = Date.now();
    }
    if (next !== first && Date.now() - lastChange >= 80) break;
    if (next === first && Date.now() - started >= 100) break;
  }
  return Date.now() - started;
}

async function waitForQuiet(page: Page, maxMs = 800): Promise<number> {
  const cap = Math.max(100, Math.min(5_000, maxMs));
  await page.waitForLoadState("domcontentloaded", { timeout: 1_000 }).catch(() => {});
  let last = Date.now();
  const touch = () => {
    last = Date.now();
  };
  page.on("request", touch);
  const started = Date.now();
  try {
    while (Date.now() - started < cap) {
      if (Date.now() - last >= 80) break;
      await page.waitForTimeout(50);
    }
  } finally {
    page.off("request", touch);
  }
  return Date.now() - started;
}

async function textLanded(page: Page, text: string): Promise<boolean> {
  const sample = text.slice(0, 120);
  return page
    .evaluate((value) => {
      // Case/space/punctuation-insensitive so masked or reformatted fields still count.
      const norm = (raw: string) =>
        raw
          .normalize("NFKC")
          .toLowerCase()
          .replace(/[\s\p{P}\p{S}]+/gu, "");
      const want = norm(value);
      const has = (got: string) => (want ? norm(got).includes(want) : got.includes(value));
      // Tag checks, not instanceof: same-origin iframe nodes come from another realm.
      let active: Element | null = document.activeElement;
      for (let depth = 0; active && depth < 8; depth += 1) {
        if (active.shadowRoot?.activeElement) {
          active = active.shadowRoot.activeElement;
          continue;
        }
        if (active.tagName === "IFRAME" || active.tagName === "FRAME") {
          let inner: Document | null = null;
          try {
            inner = (active as HTMLIFrameElement).contentDocument;
          } catch {
            inner = null;
          }
          if (!inner) return true;
          active = inner.activeElement;
          continue;
        }
        break;
      }
      if (!active) return false;
      if (active.tagName === "INPUT" || active.tagName === "TEXTAREA") {
        return has((active as HTMLInputElement).value);
      }
      const host = active as HTMLElement;
      if (host.isContentEditable) return has(host.innerText || host.textContent || "");
      return false;
    }, sample)
    .catch(() => false);
}

async function insertText(page: Page, text: string): Promise<void> {
  if (!shouldPaste(text)) {
    await page.keyboard.insertText(text);
    return;
  }
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .catch(() => {});
  const pasted = await page
    .evaluate(async (value) => {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch {
        return false;
      }
    }, text)
    .catch(() => false);
  if (pasted) {
    await page.keyboard.press("Control+V");
    return;
  }
  await page.keyboard.insertText(text);
}

async function clearMarks(page: Page): Promise<void> {
  await clearMarkOverlay(page);
}

function markNumber(ref: string): number {
  const match = /(\d+)$/.exec(ref.trim());
  const value = match ? Number(match[1]) : 0;
  return Number.isInteger(value) && value > 0 ? value : 0;
}

async function paintCursor(page: Page, x: number, y: number): Promise<void> {
  await page.evaluate(
    ({ left, top }) => {
      const id = "__agentos_cursor";
      let node = document.getElementById(id);
      if (!node) {
        node = document.createElement("div");
        node.id = id;
        node.setAttribute("aria-hidden", "true");
        node.style.cssText =
          "position:fixed;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;background:rgba(99,102,241,.92);border:2px solid #fff;box-shadow:0 0 0 1px #000;pointer-events:none;z-index:2147483647;";
        document.documentElement.appendChild(node);
      }
      node.style.left = `${left}px`;
      node.style.top = `${top}px`;
    },
    { left: x, top: y },
  );
}

function queryFromSelector(selector: string | undefined): string | undefined {
  if (!selector) return undefined;
  const aria = selector.match(/aria-label\s*=\s*["']([^"']+)["']/i);
  if (aria?.[1]) return aria[1];
  const testId = selector.match(/data-testid\s*=\s*["']([^"']+)["']/i);
  if (testId?.[1]) return testId[1].replace(/[-_]/g, " ");
  return undefined;
}

function clickRequest(input: {
  ref?: string;
  query?: string;
  x?: number;
  y?: number;
  expect?: string;
}): ComputerRequest {
  return {
    action: "click",
    ...(input.ref ? { ref: input.ref } : {}),
    ...(input.query ? { query: input.query } : {}),
    ...(input.x !== undefined ? { x: input.x } : {}),
    ...(input.y !== undefined ? { y: input.y } : {}),
    ...(input.expect ? { expect: input.expect } : {}),
  };
}

async function dismissBlocker(
  page: Page,
  hooks: ComputerHooks,
  query?: string,
  ref?: string,
): Promise<string | null> {
  const elements = await readElements(page);
  const dismiss = findDismissControl(elements);
  if (!dismiss) return null;
  const wanted = (query ?? "").toLowerCase();
  const named = dismiss.name.toLowerCase();
  if (wanted && (named.includes(wanted) || wanted.includes(named))) return null;
  if (ref && dismiss.ref === ref) return null;
  await clickAt(
    page,
    dismiss.x + dismiss.width / 2,
    dismiss.y + dismiss.height / 2,
    "left",
    1,
    hooks,
  );
  await page.waitForTimeout(40);
  return dismiss.name;
}

async function settleElements(
  page: Page,
  runtime: ComputerRuntime,
  query?: string,
): Promise<TargetElement[]> {
  let elements = await readElements(page);
  if (!query) return elements;
  const started = Date.now();
  while (Date.now() - started < 800) {
    const found = findUniqueElement(elements, query, { action: "click" });
    if (found.element || found.ambiguous || found.fallback === "enter") return elements;
    await page.waitForTimeout(80);
    elements = await readElements(page);
  }
  return elements.length ? elements : runtime.elements;
}

function roundPoint(point: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.round(point.x), y: Math.round(point.y) };
}
