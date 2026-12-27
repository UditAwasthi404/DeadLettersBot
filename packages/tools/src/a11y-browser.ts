/** Read Chromium's accessibility tree over CDP and act on a backend node. */

import type { CDPSession, Frame, Page } from "playwright";
import { type AxInput, type AxRef, type AxSnapshot, buildSnapshot } from "./a11y-snapshot.ts";

interface AxValue {
  value?: unknown;
}

interface CdpAxNode {
  nodeId: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: Array<{ name: string; value?: AxValue }>;
  childIds?: string[];
  backendDOMNodeId?: number;
}

const STATE_PROPS = new Set(["focused", "checked", "expanded", "selected", "pressed"]);

const FORM_ROLES = new Set([
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "slider",
  "spinbutton",
  "switch",
  "date",
  "time",
]);

export interface PageSignals {
  canvas: boolean;
  video: boolean;
  imageOnly: boolean;
}

export async function readPageTree(
  page: Page,
): Promise<{ nodes: AxInput[]; signals: PageSignals }> {
  const signals = await page
    .evaluate(() => {
      const controls = document.querySelectorAll(
        "button, a, input, textarea, select, [role='button']",
      ).length;
      return {
        canvas: document.querySelectorAll("canvas").length > 0 && controls === 0,
        video: document.querySelectorAll("video").length > 0 && controls === 0,
        imageOnly: document.images.length > 0 && controls === 0,
      };
    })
    .catch(() => ({ canvas: false, video: false, imageOnly: false }));
  const nodes: AxInput[] = [];
  const frames = page.frames();
  for (let index = 0; index < frames.length && index < MAX_FRAMES; index += 1) {
    const frame = frames[index];
    if (!frame) continue;
    if (index > 0 && !(await frameVisible(frame))) continue;
    const tree = await readFrame(page, frame, index).catch(() => []);
    nodes.push(...tree);
  }
  return { nodes, signals };
}

const MAX_FRAMES = 16;
const MARK_CAP = 40;

/** Hidden and 1px tracking iframes add nodes nobody can see or click. */
async function frameVisible(frame: Frame): Promise<boolean> {
  const element = await frame.frameElement().catch(() => null);
  if (!element) return false;
  const box = await element.boundingBox().catch(() => null);
  await element.dispose().catch(() => {});
  return Boolean(box && box.width >= 4 && box.height >= 4);
}

interface FrameSession {
  client: CDPSession;
  /** CDP id of a same-process child frame that is read through an ancestor's session. */
  frameId?: string;
  shared: boolean;
}

/**
 * Same-process iframes have no CDP session of their own; Playwright refuses
 * newCDPSession for them. Attach to the nearest ancestor that has one. Backend
 * node ids resolve there; frame-scoped calls need the child's CDP frame id.
 */
async function openFrameSession(
  page: Page,
  frame: Frame,
  withFrameId = false,
): Promise<FrameSession> {
  let next: Frame | null = frame;
  while (next) {
    const owner: Frame = next;
    next = owner.parentFrame();
    const client = await page
      .context()
      .newCDPSession(owner)
      .catch(() => null);
    if (!client) continue;
    if (owner === frame) return { client, shared: false };
    const frameId = withFrameId ? await cdpFrameIdOf(client, owner, frame) : undefined;
    return frameId ? { client, frameId, shared: true } : { client, shared: true };
  }
  throw new Error("STALE_REF: frame has no CDP session");
}

interface CdpFrameTree {
  frame: { id: string; url: string; urlFragment?: string; name?: string };
  childFrames?: CdpFrameTree[];
}

/**
 * Walk the owner session's CDP frame tree along the Playwright parent chain,
 * matching url + name, and sibling order when those repeat. Page JS is never
 * evaluated: Playwright's frame.evaluate can hang on cross-origin in-process frames.
 */
async function cdpFrameIdOf(
  client: CDPSession,
  owner: Frame,
  frame: Frame,
): Promise<string | undefined> {
  const tree = (await client.send("Page.getFrameTree").catch(() => null)) as {
    frameTree?: CdpFrameTree;
  } | null;
  let node = tree?.frameTree;
  const chain: Frame[] = [];
  for (let step: Frame | null = frame; step && step !== owner; step = step.parentFrame()) {
    chain.unshift(step);
  }
  const keyOf = (url: string, name: string) => `${url}\n${name}`;
  for (const step of chain) {
    if (!node) return undefined;
    const parent = step.parentFrame();
    const key = keyOf(step.url(), step.name());
    const twins = (parent?.childFrames() ?? []).filter(
      (sibling) => keyOf(sibling.url(), sibling.name()) === key,
    );
    const candidates = (node.childFrames ?? []).filter(
      (child) =>
        keyOf(`${child.frame.url}${child.frame.urlFragment ?? ""}`, child.frame.name ?? "") === key,
    );
    node = candidates[Math.max(0, twins.indexOf(step))] ?? undefined;
  }
  return node?.frame.id;
}

export interface RefBox {
  ref: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Size of the element's own (frame) viewport. */
  viewWidth: number;
  viewHeight: number;
}

/** Frame-viewport CSS pixels. Shared by ref boxes and actOnRef clicks. */
const VIEWPORT_RECT_FN = `function() {
  if (!(this instanceof Element)) return null;
  let rect = this.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) {
    // An inline link under font-size:0 has an empty own box; its children carry the pixels.
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const child of Array.from(this.querySelectorAll("*")).slice(0, 64)) {
      const inner = child.getBoundingClientRect();
      if (inner.width < 2 || inner.height < 2) continue;
      left = Math.min(left, inner.left);
      top = Math.min(top, inner.top);
      right = Math.max(right, inner.right);
      bottom = Math.max(bottom, inner.bottom);
    }
    if (right > left && bottom > top) rect = { x: left, y: top, width: right - left, height: bottom - top };
  }
  const view = this.ownerDocument.defaultView;
  return {
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    viewWidth: view ? view.innerWidth : 0,
    viewHeight: view ? view.innerHeight : 0,
  };
}`;

async function viewportRect(client: CDPSession, objectId: string): Promise<ViewportRect | null> {
  const evaluated = (await client
    .send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: VIEWPORT_RECT_FN,
      returnByValue: true,
    })
    .catch(() => null)) as { result?: { value?: ViewportRect | null } } | null;
  const value = evaluated?.result?.value;
  if (
    !value ||
    typeof value.x !== "number" ||
    typeof value.y !== "number" ||
    typeof value.width !== "number" ||
    typeof value.height !== "number"
  ) {
    return null;
  }
  return {
    ...value,
    viewWidth: typeof value.viewWidth === "number" ? value.viewWidth : 0,
    viewHeight: typeof value.viewHeight === "number" ? value.viewHeight : 0,
  };
}

/** True when the box overlaps a width x height viewport. An unknown (0) size counts as overlap. */
function overlapsView(
  box: { x: number; y: number; width: number; height: number },
  width: number,
  height: number,
): boolean {
  if (width <= 0 || height <= 0) return true;
  return box.x + box.width > 0 && box.y + box.height > 0 && box.x < width && box.y < height;
}

async function pageViewport(page: Page): Promise<{ width: number; height: number }> {
  const size = page.viewportSize();
  if (size) return size;
  return page
    .evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
    .catch(() => ({ width: 0, height: 0 }));
}

/**
 * Page-viewport boxes for accessibility refs. The ref string is the set-of-marks id.
 * Iframe refs include the frame's content offset. With several refs, boxes outside
 * the viewport are skipped before the 40-box cap, so a scrolled page still gets marks
 * for what is on screen. A single ref returns its box wherever it is.
 */
export async function refBoxes(
  page: Page,
  refs: readonly AxRef[],
  options: { onscreen?: boolean } = {},
): Promise<RefBox[]> {
  const onscreen = options.onscreen ?? refs.length > 1;
  const boxes: RefBox[] = [];
  const frames = page.frames();
  const grouped = new Map<number, AxRef[]>();
  for (const ref of refs) {
    if (ref.backendNodeId === undefined) continue;
    const list = grouped.get(ref.frameIndex) ?? [];
    list.push(ref);
    grouped.set(ref.frameIndex, list);
  }
  const viewport = onscreen ? await pageViewport(page) : null;
  for (const [index, list] of grouped) {
    if (boxes.length >= MARK_CAP) break;
    const frame = frames[index];
    if (!frame) continue;
    const session = await openFrameSession(page, frame).catch(() => null);
    if (!session) continue;
    const { client } = session;
    try {
      const offset = await frameOffset(page, frame);
      await client.send("DOM.enable").catch(() => {});
      for (const ref of list) {
        if (boxes.length >= MARK_CAP) break;
        const resolved = (await client
          .send("DOM.resolveNode", { backendNodeId: ref.backendNodeId })
          .catch(() => null)) as { object?: { objectId?: string } } | null;
        const objectId = resolved?.object?.objectId;
        if (!objectId) continue;
        const value = await viewportRect(client, objectId);
        if (!value || value.width < 2 || value.height < 2) continue;
        const box = {
          ref: ref.ref,
          x: value.x + offset.x,
          y: value.y + offset.y,
          width: value.width,
          height: value.height,
        };
        if (
          viewport &&
          !(
            overlapsView(value, value.viewWidth, value.viewHeight) &&
            overlapsView(box, viewport.width, viewport.height)
          )
        ) {
          continue;
        }
        boxes.push(box);
      }
    } finally {
      await client.detach().catch(() => {});
    }
  }
  return boxes;
}

export async function snapshotPage(
  page: Page,
  options: { page?: number; expandRef?: string; snapshotId?: string } = {},
): Promise<AxSnapshot> {
  const { nodes, signals } = await readPageTree(page);
  return buildSnapshot(nodes, { ...options, signals });
}

/** True when form-like controls exist and are no longer locked by hydration. */
export async function formControlsReady(page: Page): Promise<boolean | null> {
  return page
    .evaluate(() => {
      if (
        document.documentElement.getAttribute("aria-busy") === "true" ||
        document.body?.getAttribute("aria-busy") === "true"
      ) {
        return false;
      }
      const controls = Array.from(
        document.querySelectorAll(
          "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']), textarea, select, [role='textbox'], [role='radio'], [role='checkbox'], [role='listbox'], [role='combobox'], [role='option'], [role='slider']",
        ),
      ).filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        if (node.getAttribute("aria-hidden") === "true") return false;
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden") return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      if (controls.length === 0) return null;
      const interactive = controls.filter((node) => {
        const aria = node.getAttribute("aria-disabled");
        if (aria === "true") return false;
        if (
          (node instanceof HTMLInputElement ||
            node instanceof HTMLTextAreaElement ||
            node instanceof HTMLSelectElement ||
            node instanceof HTMLButtonElement) &&
          node.disabled
        ) {
          return false;
        }
        return true;
      });
      // Hydration often disables every control at once; wait until most are free.
      return interactive.length >= Math.max(1, Math.ceil(controls.length * 0.6));
    })
    .catch(() => null);
}

export async function actOnRef(
  page: Page,
  ref: AxRef,
  action: "click" | "double_click" | "right_click" | "type" | "select" | "focus" | "scroll",
  text = "",
  options: { submit?: boolean } = {},
): Promise<{ x: number; y: number } | undefined> {
  const frame = page.frames()[ref.frameIndex] ?? page.mainFrame();
  if (ref.backendNodeId === undefined) throw new Error("STALE_REF: element has no backend node");
  const { client } = await openFrameSession(page, frame);
  try {
    await client.send("DOM.enable").catch(() => {});
    const resolved = (await client.send("DOM.resolveNode", {
      backendNodeId: ref.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error("STALE_REF: element is gone");
    const connected = await callOn<boolean>(
      client,
      objectId,
      "function() { return Boolean(this && this.isConnected !== false); }",
    );
    if (!connected) throw new Error("STALE_REF: element detached from DOM");
    if (action === "type" || action === "select") {
      const wrote = (await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: typeFn(action),
        arguments: [{ value: text }],
        returnByValue: true,
      })) as { result?: { value?: string } };
      const mode = wrote.result?.value ?? "miss";
      if (action === "select") {
        if (mode !== "value") {
          throw new Error(
            `SELECT_MISSED: no option "${text.slice(0, 60)}" in a native select. Use select_option for custom dropdowns.`,
          );
        }
        return;
      }
      if (mode === "miss") throw new Error("TYPE_MISSED: that ref is not a text field");
      if (mode === "focus") {
        // insertText goes to whatever has focus, so a wrapper that kept focus elsewhere
        // would type into the wrong field. Click it once, then refuse if still unfocused.
        let focused = await callOn<boolean>(client, objectId, FOCUS_WITHIN_FN);
        if (!focused) {
          const target = await refPoint(page, frame, client, objectId);
          if (target) {
            await page.mouse.click(target.point.x, target.point.y);
            await page.waitForTimeout(60).catch(() => {});
            focused = await callOn<boolean>(client, objectId, FOCUS_WITHIN_FN);
          }
        }
        if (!focused) throw new Error("TYPE_MISSED: could not focus a text field at that ref");
      }
      if (mode === "focus" || mode === "edit") {
        if (mode === "edit") {
          await page.keyboard.press("Control+A").catch(() => {});
        }
        await page.keyboard.insertText(text);
      }
      if (options.submit) {
        // Check before Enter: a composer clears itself once Enter lands, and a
        // wiped field must not be submitted. Without submit, the tree diff judges it.
        await page.waitForTimeout(30).catch(() => {});
        const landed = await callOn<{ ok: boolean; shows?: string }>(
          client,
          objectId,
          TEXT_LANDED_FN,
          [text],
        );
        if (landed && !landed.ok) {
          throw new Error(
            `TYPE_MISSED: the field shows "${(landed.shows ?? "").slice(0, 60)}", so Enter was not pressed`,
          );
        }
        await page.keyboard.press("Enter");
      }
      return;
    }
    if (action === "focus" || action === "scroll") {
      await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration:
          action === "focus"
            ? "function() { if (this instanceof HTMLElement) this.focus(); }"
            : "function() { if (this instanceof HTMLElement) this.scrollIntoView({ block: 'center' }); }",
      });
      return;
    }
    // Pointer path: scroll into view, then click a point that hit-tests to the target.
    // Points are frame-viewport CSS pixels (same space as refBoxes); page.mouse uses the
    // top-level viewport, so iframe targets add the frame's content-box offset.
    await client.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration:
        "function() { if (this instanceof HTMLElement) this.scrollIntoView({ block: 'center', inline: 'center' }); }",
    });
    await page.waitForTimeout(40).catch(() => {});
    const aimed = (await client
      .send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: CLICK_POINT_FN,
        returnByValue: true,
      })
      .catch(() => null)) as { result?: { value?: ClickPoint | null } } | null;
    const spot = aimed?.result?.value;
    if (!spot) throw new Error("STALE_REF: element has no box");
    if (!spot.ok) {
      throw new Error(
        spot.offscreen
          ? "OCCLUDED: target is outside the viewport; scroll or open its container first"
          : `OCCLUDED: ${spot.cover || "another element covers the target"}`,
      );
    }
    const offset = await frameOffset(page, frame);
    const point = { x: spot.x + offset.x, y: spot.y + offset.y };
    const frameCover = await coveredFrame(page, frame, point);
    if (frameCover) throw new Error(`OCCLUDED: ${frameCover}`);
    await page.mouse.move(point.x, point.y);
    if (action === "right_click") {
      await page.mouse.click(point.x, point.y, { button: "right" });
    } else {
      await page.mouse.click(point.x, point.y, {
        clickCount: action === "double_click" ? 2 : 1,
      });
    }
    return point;
  } finally {
    await client.detach().catch(() => {});
  }
}

async function refPoint(
  page: Page,
  frame: Frame,
  client: CDPSession,
  objectId: string,
): Promise<{ local: { x: number; y: number }; point: { x: number; y: number } } | undefined> {
  await client.send("Runtime.callFunctionOn", {
    objectId,
    functionDeclaration:
      "function() { if (this instanceof HTMLElement) this.scrollIntoView({ block: 'center', inline: 'center' }); }",
  });
  await page.waitForTimeout(40).catch(() => {});
  const rect = await viewportRect(client, objectId);
  if (!rect || rect.width < 2 || rect.height < 2) return undefined;
  const local = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const offset = await frameOffset(page, frame);
  return { local, point: { x: local.x + offset.x, y: local.y + offset.y } };
}

async function callOn<T>(
  client: CDPSession,
  objectId: string,
  functionDeclaration: string,
  args: unknown[] = [],
): Promise<T | undefined> {
  const out = (await client
    .send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration,
      arguments: args.map((value) => ({ value })),
      returnByValue: true,
    })
    .catch(() => null)) as { result?: { value?: T } } | null;
  return out?.result?.value;
}

// Deep focus (through open shadow roots) must sit on an editable node inside the ref.
const FOCUS_WITHIN_FN = `function() {
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body || a === document.documentElement) return false;
  const editable = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ||
    (a instanceof HTMLElement && a.isContentEditable);
  if (!editable) return false;
  for (let n = a; n; n = n.parentNode || n.host || null) if (n === this) return true;
  return false;
}`;

// Case/space/punctuation-insensitive so masked or reformatted fields still count.
const TEXT_LANDED_FN = `function(text) {
  const norm = (s) => String(s || "").normalize("NFKC").toLowerCase().replace(/[\\s\\p{P}\\p{S}]+/gu, "");
  const want = norm(text);
  const has = (v) => want ? norm(v).includes(want) : String(v || "").includes(text);
  const read = (el) => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
    if (el instanceof HTMLElement && el.isContentEditable) return el.innerText || el.textContent || "";
    return null;
  };
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  const fields = [this, a];
  if (this instanceof Element) {
    const inner = this.querySelector("input, textarea, [contenteditable]");
    if (inner) fields.push(inner);
  }
  let shows = "";
  for (const el of fields) {
    const v = read(el);
    if (v === null) continue;
    if (has(v)) return { ok: true };
    if (!shows) shows = v;
  }
  return { ok: false, shows };
}`;

type ClickPoint =
  | { ok: true; x: number; y: number }
  | { ok: false; cover?: string; offscreen?: boolean; x?: number; y?: number };

/**
 * Pick a frame-viewport point that hit-tests to the element. Tries the box center,
 * then each line fragment (a wrapped link's center can sit between its lines).
 * Hit-tests in the element's own tree scope and walks slots and shadow hosts, so
 * controls inside web components are not reported as covered by their host.
 */
const CLICK_POINT_FN = `function() {
  if (!(this instanceof Element)) return null;
  const box = this.getBoundingClientRect();
  let rects = [box, ...Array.from(this.getClientRects())];
  if (box.width < 2 || box.height < 2) {
    // An inline link under font-size:0 has an empty own box; its children carry the pixels.
    rects = [];
    for (const child of Array.from(this.querySelectorAll("*")).slice(0, 64)) {
      for (const rect of Array.from(child.getClientRects())) {
        if (rect.width >= 2 && rect.height >= 2) rects.push(rect);
      }
    }
    if (!rects.length) return null;
  }
  const view = this.ownerDocument.defaultView;
  const width = view ? view.innerWidth : 0;
  const height = view ? view.innerHeight : 0;
  const root = this.getRootNode();
  const scope = root && typeof root.elementFromPoint === "function" ? root : this.ownerDocument;
  const up = (node) => node.assignedSlot || node.parentNode || node.host || null;
  const target = this;
  const owns = (hit) => {
    for (let node = hit; node; node = up(node)) if (node === target) return true;
    // Light-DOM children of our shadow host render inside the component.
    return Boolean(root && root.host && root.host.contains(hit));
  };
  const ancestor = (hit) => {
    for (let node = up(target); node; node = up(node)) if (node === hit) return true;
    return false;
  };
  let first = null;
  for (const rect of rects) {
    const left = Math.max(rect.left, 0);
    const top = Math.max(rect.top, 0);
    const right = width > 0 ? Math.min(rect.right, width) : rect.right;
    const bottom = height > 0 ? Math.min(rect.bottom, height) : rect.bottom;
    if (right - left < 1 || bottom - top < 1) continue;
    const x = (left + right) / 2;
    const y = (top + bottom) / 2;
    const hit = scope.elementFromPoint(x, y);
    if (!hit) continue;
    if (owns(hit)) return { ok: true, x, y };
    if (!first) first = { x, y, hit };
  }
  if (!first) return { ok: false, offscreen: true };
  // An ancestor under the point means the target ignores pointer events; the click reaches the ancestor.
  if (ancestor(first.hit)) return { ok: true, x: first.x, y: first.y };
  const cover = (first.hit.getAttribute("aria-label") || first.hit.textContent || "")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, 80);
  return { ok: false, cover, x: first.x, y: first.y };
}`;

/** Where the frame's viewport starts in page-viewport CSS pixels (inside border and padding). */
async function frameOffset(page: Page, frame: Frame): Promise<{ x: number; y: number }> {
  if (frame === page.mainFrame()) return { x: 0, y: 0 };
  const element = await frame.frameElement().catch(() => null);
  if (!element) return { x: 0, y: 0 };
  try {
    const box = await element.boundingBox();
    if (!box) return { x: 0, y: 0 };
    const inset = await element
      .evaluate((node) => {
        const el = node as Element;
        const style = getComputedStyle(el);
        return {
          x: el.clientLeft + (Number.parseFloat(style.paddingLeft) || 0),
          y: el.clientTop + (Number.parseFloat(style.paddingTop) || 0),
        };
      })
      .catch(() => ({ x: 0, y: 0 }));
    return { x: box.x + inset.x, y: box.y + inset.y };
  } catch {
    return { x: 0, y: 0 };
  } finally {
    await element.dispose().catch(() => {});
  }
}

/**
 * An overlay in a parent document (cookie bar, modal backdrop) can cover the iframe
 * itself; the in-frame hit test cannot see that. Returns the cover text, or null.
 */
async function coveredFrame(
  page: Page,
  frame: Frame,
  point: { x: number; y: number },
): Promise<string | null> {
  for (let child = frame; child !== page.mainFrame(); ) {
    const parent = child.parentFrame();
    if (!parent) return null;
    const element = await child.frameElement().catch(() => null);
    if (!element) return null;
    const origin = await frameOffset(page, parent);
    const cover = await element
      .evaluate(
        (node, at) => {
          const root = node.getRootNode() as Document | ShadowRoot;
          const scope = typeof root.elementFromPoint === "function" ? root : document;
          const hit = scope.elementFromPoint(at.x, at.y);
          if (!hit || hit === node) return null;
          const text = (hit.getAttribute("aria-label") || hit.textContent || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 80);
          return text || "another element covers the frame";
        },
        { x: point.x - origin.x, y: point.y - origin.y },
      )
      .catch(() => null);
    await element.dispose().catch(() => {});
    if (cover) return cover;
    child = parent;
  }
  return null;
}

/**
 * Settle-time click for a cookie/consent control: pointer first, one retry after a
 * short wait (banners animate in), then a DOM click. The DOM fallback is limited to
 * consent dismissal; model-driven clicks keep the OCCLUDED gate.
 */
export async function dismissConsent(page: Page, ref: AxRef): Promise<"pointer" | "dom"> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await actOnRef(page, ref, "click");
      return "pointer";
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!message.startsWith("OCCLUDED")) throw err;
      await page.waitForTimeout(300).catch(() => {});
    }
  }
  const frame = page.frames()[ref.frameIndex] ?? page.mainFrame();
  if (ref.backendNodeId === undefined) throw new Error("STALE_REF: element has no backend node");
  const { client } = await openFrameSession(page, frame);
  try {
    await client.send("DOM.enable").catch(() => {});
    const resolved = (await client.send("DOM.resolveNode", {
      backendNodeId: ref.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error("STALE_REF: element is gone");
    await client.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: "function() { if (this instanceof HTMLElement) this.click(); }",
    });
    return "dom";
  } finally {
    await client.detach().catch(() => {});
  }
}

export type FormAction = "select_option" | "set_checked" | "set_date" | "set_time";

export async function actFormOnRef(
  page: Page,
  ref: AxRef,
  action: FormAction,
  text: string,
  options: { checked?: boolean; values?: string[] } = {},
): Promise<{ ok: boolean; detail: string }> {
  const frame = page.frames()[ref.frameIndex] ?? page.mainFrame();
  if (ref.backendNodeId === undefined) throw new Error("STALE_REF: element has no backend node");
  const { client } = await openFrameSession(page, frame);
  try {
    await client.send("DOM.enable").catch(() => {});
    const resolved = (await client.send("DOM.resolveNode", {
      backendNodeId: ref.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error("STALE_REF: element is gone");

    if (action === "select_option") {
      // Native <select> can be set in one shot.
      const native = (await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: `function(label) {
          if (!(this instanceof HTMLSelectElement)) return { ok: false, native: false };
          const wanted = String(label || '').trim().toLowerCase();
          const option = [...this.options].find((item) => {
            const text = (item.label || item.text || item.value || '').trim().toLowerCase();
            return text === wanted || text.includes(wanted);
          });
          if (!option) return { ok: false, native: true, detail: 'option not found' };
          this.value = option.value;
          this.dispatchEvent(new Event('input', { bubbles: true }));
          this.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, native: true, detail: 'selected ' + (option.label || option.text) };
        }`,
        arguments: [{ value: text }],
        returnByValue: true,
      })) as { result?: { value?: { ok?: boolean; native?: boolean; detail?: string } } };
      if (native.result?.value?.native) {
        return {
          ok: Boolean(native.result.value.ok),
          detail: String(native.result.value.detail ?? "select_option failed"),
        };
      }
      // ARIA listbox: real pointer events to open, then click the lowest matching option.
      await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration:
          "function() { if (this instanceof HTMLElement) this.scrollIntoView({ block: 'center' }); }",
      });
      await page.waitForTimeout(100).catch(() => {});
      const model = (await client
        .send("DOM.getBoxModel", {
          backendNodeId: ref.backendNodeId,
        })
        .catch(() => null)) as { model?: { content?: number[] } } | null;
      const quad = model?.model?.content;
      let listboxBox: { x: number; y: number } | null = null;
      if (quad && quad.length >= 8) {
        const xs = [quad[0], quad[2], quad[4], quad[6]].filter(
          (n): n is number => typeof n === "number",
        );
        const ys = [quad[1], quad[3], quad[5], quad[7]].filter(
          (n): n is number => typeof n === "number",
        );
        listboxBox = {
          x: (Math.min(...xs) + Math.max(...xs)) / 2,
          y: (Math.min(...ys) + Math.max(...ys)) / 2,
        };
      }
      if (!listboxBox) return { ok: false, detail: "listbox not found" };
      await page.mouse.click(listboxBox.x, listboxBox.y);
      await page.waitForTimeout(450).catch(() => {});
      let target: { x: number; y: number } | null = null;
      for (let attempt = 0; attempt < 5 && !target; attempt += 1) {
        target = await page.evaluate((label) => {
          const wanted = String(label || "")
            .trim()
            .toLowerCase();
          const options = Array.from(document.querySelectorAll('[role="option"]')).filter((opt) => {
            const text = (opt.getAttribute("aria-label") || opt.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase();
            const rect = opt.getBoundingClientRect();
            return (text === wanted || text.includes(wanted)) && rect.height > 0 && rect.width > 0;
          });
          if (!options.length) return null;
          const best = options.sort(
            (a, b) => b.getBoundingClientRect().y - a.getBoundingClientRect().y,
          )[0];
          if (!best) return null;
          const rect = best.getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }, text);
        if (!target) await page.waitForTimeout(150).catch(() => {});
      }
      if (!target) return { ok: false, detail: "option not found" };
      await page.mouse.click(target.x, target.y);
      await page.waitForTimeout(250).catch(() => {});
      await page.keyboard.press("Escape").catch(() => {});
      const selected = await page.evaluate((label) => {
        const wanted = String(label || "")
          .trim()
          .toLowerCase();
        const picked = Array.from(document.querySelectorAll('[role="option"]'))
          .filter((opt) => opt.getAttribute("aria-selected") === "true")
          .map((opt) =>
            (opt.getAttribute("aria-label") || opt.textContent || "")
              .replace(/\s+/g, " ")
              .trim()
              .toLowerCase(),
          );
        return picked.some((name) => name === wanted || name.includes(wanted));
      }, text);
      return {
        ok: selected,
        detail: selected ? `selected ${text}` : `clicked ${text} but not selected`,
      };
    }

    if (action === "set_checked") {
      const values = options.values?.length
        ? options.values
        : text
          ? text
              .split(",")
              .map((part) => part.trim())
              .filter(Boolean)
          : [];
      const wanted =
        options.checked === undefined ? (values.length ? null : true) : options.checked;
      const result = (await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: setCheckedFn(),
        arguments: [{ value: wanted }, { value: values }],
        returnByValue: true,
      })) as { result?: { value?: { ok?: boolean; detail?: string } } };
      return {
        ok: Boolean(result.result?.value?.ok),
        detail: String(result.result?.value?.detail ?? "set_checked failed"),
      };
    }

    if (action === "set_date") {
      const result = (await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: setDateFn(),
        arguments: [{ value: text }],
        returnByValue: true,
      })) as { result?: { value?: { ok?: boolean; detail?: string } } };
      return {
        ok: Boolean(result.result?.value?.ok),
        detail: String(result.result?.value?.detail ?? "set_date failed"),
      };
    }

    const parsed = parseTimeParts(text);
    if (!parsed) return { ok: false, detail: "expected HH:MM" };
    const filled = await page.evaluate((parts) => {
      // Types omitted: Playwright serializes this function into the browser.
      const setValue = (el: unknown, value: unknown) => {
        if (!(el instanceof HTMLInputElement) || typeof value !== "string") return;
        el.focus();
        const descriptor = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          "value",
        );
        if (descriptor?.set) descriptor.set.call(el, value);
        else el.value = value;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      const scope =
        document
          .querySelector('[aria-label*="time" i], [role="group"]')
          ?.closest('[role="listitem"], .Qr7Oae, .item, form, div') || document;
      const hour =
        document.querySelector('input[aria-label="Hour"], [role="combobox"][aria-label="Hour"]') ||
        scope.querySelector('input[aria-label*="Hour" i]');
      const minute =
        document.querySelector(
          'input[aria-label="Minute"], [role="combobox"][aria-label="Minute"]',
        ) || scope.querySelector('input[aria-label*="Minute" i]');
      const timeInput = document.querySelector('input[type="time"]');
      if (timeInput instanceof HTMLInputElement) {
        setValue(timeInput, `${parts.hour24}:${parts.minute}`);
        return { ok: timeInput.value.length > 0, detail: `time=${timeInput.value}`, ampm: "" };
      }
      if (hour) setValue(hour, parts.hour24);
      if (minute) setValue(minute, parts.minute);
      const hourVal = hour instanceof HTMLInputElement ? hour.value : "";
      const minuteVal = minute instanceof HTMLInputElement ? minute.value : "";
      const hasAmPm = Boolean(
        document.querySelector(
          '#ampm, [aria-label*="AM" i], [aria-label*="PM" i], [aria-label*="meridiem" i]',
        ),
      );
      return {
        ok: Boolean(hourVal || minuteVal),
        detail: `time parts ${hourVal}:${minuteVal}`,
        ampm: hasAmPm ? parts.ampm : "",
        hourOk: hourVal === parts.hour24 || hourVal === parts.hour12,
        minuteOk: minuteVal === parts.minute,
      };
    }, parsed);
    if (filled.ampm) {
      await page.evaluate((period) => {
        const boxes = Array.from(
          document.querySelectorAll('[role="listbox"], [role="combobox"], select'),
        );
        for (const box of boxes) {
          const options = Array.from(box.querySelectorAll('[role="option"]'));
          const optionAmPm = options.some((opt) =>
            /^(am|pm)$/i.test((opt.textContent || "").trim()),
          );
          if (!optionAmPm) continue;
          if (box instanceof HTMLElement) box.click();
          const option = Array.from(document.querySelectorAll('[role="option"]')).find(
            (opt) => (opt.textContent || "").trim().toUpperCase() === period.toUpperCase(),
          );
          if (option instanceof HTMLElement) {
            option.click();
            return;
          }
        }
      }, filled.ampm);
    }
    // Google Forms time comboboxes often ignore .value — fall back to typing.
    if (!filled.minuteOk || !filled.hourOk) {
      const hour = page.locator('input[aria-label="Hour"], [role="combobox"][aria-label="Hour"]');
      const minute = page.locator(
        'input[aria-label="Minute"], [role="combobox"][aria-label="Minute"]',
      );
      if (await hour.count()) {
        await hour
          .first()
          .click({ timeout: 2_000 })
          .catch(() => {});
        await page.keyboard.press("Control+A").catch(() => {});
        await page.keyboard.insertText(parsed.hour24);
      }
      if (await minute.count()) {
        await minute
          .first()
          .click({ timeout: 2_000 })
          .catch(() => {});
        await page.keyboard.press("Control+A").catch(() => {});
        await page.keyboard.insertText(parsed.minute);
      }
    }
    const final = await page.evaluate(() => ({
      hour: (document.querySelector('input[aria-label="Hour"]') as HTMLInputElement | null)?.value,
      minute: (document.querySelector('input[aria-label="Minute"]') as HTMLInputElement | null)
        ?.value,
    }));
    return {
      ok: Boolean(final.hour || final.minute || filled.ok),
      detail: `time=${final.hour ?? ""}:${final.minute ?? ""}`,
    };
  } finally {
    await client.detach().catch(() => {});
  }
}

export interface RingBufferFrame {
  damageSeq: number;
  capturedAtMs: number;
  bytes: number;
  jpegBase64: string;
}

/**
 * Monotonic X11 damage guard: only accept a ring-buffer JPEG when its `damageSeq`
 * strictly exceeds `preActionDamageSeq` and `capturedAtMs >= actionDoneAtMs`,
 * guaranteeing we never return a stale pre-click frame.
 */
export function selectFreshRingFrame(
  ring: RingBufferFrame | null | undefined,
  preActionDamageSeq: number,
  actionDoneAtMs: number,
): { data: string; bytes: number } | null {
  if (!ring || !ring.jpegBase64) return null;
  if (ring.damageSeq <= preActionDamageSeq) return null;
  if (ring.capturedAtMs < actionDoneAtMs) return null;
  return { data: ring.jpegBase64, bytes: ring.jpegBase64.length };
}

async function fetchSidecarRingFrame(): Promise<{
  ring: RingBufferFrame;
  preActionDamageSeq: number;
} | null> {
  const url = process.env.AGENTOS_STREAM_FRAME_URL?.trim();
  if (!url) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(400) });
  if (!response.ok) return null;
  const body = (await response.json()) as {
    damageSeq?: number;
    capturedAtMs?: number;
    jpegBase64?: string;
  };
  if (!body.jpegBase64 || typeof body.damageSeq !== "number") return null;
  return {
    ring: {
      damageSeq: body.damageSeq,
      capturedAtMs: body.capturedAtMs ?? Date.now(),
      bytes: body.jpegBase64.length,
      jpegBase64: body.jpegBase64,
    },
    preActionDamageSeq: Math.max(0, body.damageSeq - 1),
  };
}

export async function captureJpeg(
  page: Page,
  ringCheck?: { ring: RingBufferFrame | null; preActionDamageSeq: number; actionDoneAtMs: number },
): Promise<{ data: string; bytes: number }> {
  if (ringCheck) {
    const fast = selectFreshRingFrame(
      ringCheck.ring,
      ringCheck.preActionDamageSeq,
      ringCheck.actionDoneAtMs,
    );
    if (fast) return fast;
  } else {
    const fetched = await fetchSidecarRingFrame().catch(() => null);
    if (fetched) {
      const fast = selectFreshRingFrame(fetched.ring, fetched.preActionDamageSeq, 0);
      if (fast) return fast;
    }
  }
  const buffer = await page.screenshot({ type: "jpeg", quality: 40, scale: "css", timeout: 5_000 });
  const data = buffer.toString("base64");
  return { data, bytes: data.length };
}

async function readFrame(page: Page, frame: Frame, frameIndex: number): Promise<AxInput[]> {
  const session = await openFrameSession(page, frame, true);
  const { client } = session;
  try {
    // Without its CDP id, a shared frame would re-read the ancestor's tree.
    if (session.shared && !session.frameId) return [];
    await client.send("Accessibility.enable").catch(() => {});
    const tree = (await client.send(
      "Accessibility.getFullAXTree",
      session.frameId ? { frameId: session.frameId } : {},
    )) as { nodes?: CdpAxNode[] };
    const raw = tree.nodes ?? [];
    const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
    const draft = raw.map((node) => ({
      node,
      role: normalizeRole(axString(node.role)),
      states: statesOf(node),
      hidden: false,
      drop: false,
    }));
    const interactive = draft.filter(
      (item) =>
        item.node.backendDOMNodeId !== undefined &&
        !item.node.ignored &&
        (item.role === "button" || item.role === "link" || FORM_ROLES.has(item.role)),
    );
    await mapPool(interactive, 8, async (item) => {
      const backend = item.node.backendDOMNodeId;
      if (backend === undefined) return;
      const info = await domStateOf(client, backend);
      if (!info) return;
      if (info.hidden) {
        // Prefer visible ARIA widgets; drop hidden native inputs from the outline.
        item.drop = true;
        item.states.push("hidden");
      }
      // Disabled only from the element's own DOM state — never trust AX inheritance.
      item.states = item.states.filter((state) => state !== "disabled");
      if (info.disabled) item.states.push("disabled");
    });
    const textNodes = draft.filter(
      (item) =>
        TEXT_ROLES.has(item.role) && item.node.backendDOMNodeId !== undefined && !item.node.ignored,
    );
    await mapPool(textNodes, 8, async (item) => {
      const backend = item.node.backendDOMNodeId;
      if (backend === undefined) return;
      const box = await boxOf(client, backend);
      if (box && (box.y + box.height < 0 || box.y > viewport.height)) item.states.push("offscreen");
    });
    const nodes: AxInput[] = [];
    for (const item of draft) {
      if (item.drop) continue;
      const { node, role, states } = item;
      nodes.push({
        id: `${frameIndex}:${node.nodeId}`,
        role: role,
        name: axString(node.name),
        value: axString(node.value),
        states,
        childIds: (node.childIds ?? []).map((id) => `${frameIndex}:${id}`),
        ...(node.backendDOMNodeId !== undefined ? { backendNodeId: node.backendDOMNodeId } : {}),
        frameIndex,
        ignored: node.ignored === true,
      });
    }
    return nodes;
  } finally {
    await client.detach().catch(() => {});
  }
}

async function boxOf(
  client: CDPSession,
  backendNodeId: number,
): Promise<{ y: number; height: number } | null> {
  try {
    const model = (await client.send("DOM.getBoxModel", { backendNodeId })) as {
      model?: { content?: number[] };
    };
    const quad = model.model?.content;
    if (!quad || quad.length < 6) return null;
    const ys = [quad[1], quad[3], quad[5], quad[7]].filter(
      (value): value is number => typeof value === "number",
    );
    if (!ys.length) return null;
    const top = Math.min(...ys);
    const bottom = Math.max(...ys);
    return { y: top, height: bottom - top };
  } catch {
    return null;
  }
}

async function domStateOf(
  client: CDPSession,
  backendNodeId: number,
): Promise<{ disabled: boolean; hidden: boolean } | null> {
  try {
    await client.send("DOM.enable").catch(() => {});
    const resolved = (await client.send("DOM.resolveNode", { backendNodeId })) as {
      object?: { objectId?: string };
    };
    const objectId = resolved.object?.objectId;
    if (!objectId) return null;
    const evaluated = (await client.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration: `function() {
        if (!(this instanceof Element)) return { disabled: false, hidden: true };
        const el = this;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const type = el instanceof HTMLInputElement ? el.type : '';
        const hidden =
          el.getAttribute('aria-hidden') === 'true' ||
          el.hasAttribute('hidden') ||
          type === 'hidden' ||
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          Number(style.opacity || '1') === 0 ||
          (rect.width < 2 && rect.height < 2);
        const ownAria = el.getAttribute('aria-disabled');
        const hasDisabledAttr = el.hasAttribute('disabled');
        const native =
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLButtonElement ||
          el instanceof HTMLOptionElement ||
          el instanceof HTMLFieldSetElement;
        const nativeDisabled = native && hasDisabledAttr && el.disabled;
        // Own state only: native disabled attribute, or aria-disabled=true on this node.
        const disabled = Boolean(nativeDisabled || ownAria === 'true');
        return { disabled, hidden };
      }`,
      returnByValue: true,
    })) as {
      result?: { value?: { disabled?: boolean; hidden?: boolean } };
    };
    const value = evaluated.result?.value;
    if (!value) return null;
    return {
      disabled: Boolean(value.disabled),
      hidden: Boolean(value.hidden),
    };
  } catch {
    return null;
  }
}

function statesOf(node: CdpAxNode): string[] {
  const states: string[] = [];
  for (const prop of node.properties ?? []) {
    if (!STATE_PROPS.has(prop.name)) continue;
    const raw = prop.value?.value;
    if (raw === true || raw === "true") states.push(prop.name);
    // checked can be "mixed"
    if (prop.name === "checked" && (raw === "mixed" || raw === "true")) {
      if (!states.includes("checked")) states.push("checked");
    }
  }
  return states;
}

function axString(value: AxValue | undefined): string {
  if (!value || value.value == null) return "";
  return typeof value.value === "string"
    ? value.value
    : typeof value.value === "number"
      ? String(value.value)
      : "";
}

const TEXT_ROLES = new Set(["statictext", "heading", "label", "paragraph", "listitem"]);

const ROLE_MAP: Record<string, string> = {
  textfield: "textbox",
  textarea: "textbox",
  searchbox: "searchbox",
  checkbox: "checkbox",
  radiobutton: "radio",
  popupbutton: "combobox",
  combobox: "combobox",
  listbox: "listbox",
  menuitem: "menuitem",
  statictext: "statictext",
  inlinetextbox: "statictext",
  heading: "heading",
  button: "button",
  link: "link",
  image: "image",
  canvas: "canvas",
  video: "video",
  date: "date",
  time: "time",
};

function normalizeRole(role: string): string {
  const key = role.toLowerCase();
  return ROLE_MAP[key] ?? key;
}

async function mapPool<T>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      const item = items[index];
      if (item !== undefined) await run(item);
    }
  });
  await Promise.all(workers);
}

function parseTimeParts(raw: string): {
  hour24: string;
  hour12: string;
  minute: string;
  ampm: string;
} | null {
  const text = raw.trim();
  const m12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(text);
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (m12) {
    const hour12 = (m12[1] ?? "").padStart(2, "0");
    const minute = m12[2] ?? "";
    const ampm = (m12[3] ?? "").toUpperCase();
    let hour = Number(hour12);
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
    return {
      hour24: String(hour).padStart(2, "0"),
      hour12,
      minute,
      ampm,
    };
  }
  if (!m24) return null;
  const hour = Number(m24[1]);
  const minute = m24[2] ?? "";
  const hour24 = String(hour).padStart(2, "0");
  let ampm = "AM";
  let hour12 = hour;
  if (hour === 0) {
    hour12 = 12;
    ampm = "AM";
  } else if (hour === 12) {
    hour12 = 12;
    ampm = "PM";
  } else if (hour > 12) {
    hour12 = hour - 12;
    ampm = "PM";
  }
  return {
    hour24,
    hour12: String(hour12).padStart(2, "0"),
    minute,
    ampm,
  };
}

function typeFn(action: "type" | "select"): string {
  if (action === "select") {
    return `function(label) {
      if (this instanceof HTMLSelectElement) {
        const options = [...this.options];
        const wanted = String(label || '').trim().toLowerCase();
        const text = (item) => (item.label || item.text || item.value || '').trim().toLowerCase();
        const option =
          options.find((item) => item.label === label || item.value === label || item.text === label) ||
          (wanted ? options.find((item) => text(item) === wanted) || options.find((item) => text(item).includes(wanted)) : undefined);
        if (!option) return 'miss';
        this.value = option.value;
        this.dispatchEvent(new Event('input', { bubbles: true }));
        this.dispatchEvent(new Event('change', { bubbles: true }));
        return 'value';
      }
      return 'miss';
    }`;
  }
  return `function(text) {
    if (!(this instanceof HTMLElement)) return 'miss';
    this.focus();
    const setValue = (el, value) => {
      const proto = el instanceof HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor?.set) descriptor.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) {
      setValue(this, text);
      return 'value';
    }
    if (this.isContentEditable || this.getAttribute('contenteditable') === 'true') {
      // Let the harness Control+A + insertText so ProseMirror/Lexical/Gmail see real keystrokes.
      return 'edit';
    }
    const inner = this.querySelector("input:not([type=hidden]):not([disabled]), textarea:not([disabled]), [contenteditable='true'], [contenteditable='']");
    if (inner instanceof HTMLInputElement || inner instanceof HTMLTextAreaElement) {
      inner.focus();
      setValue(inner, text);
      return 'value';
    }
    if (inner instanceof HTMLElement) {
      inner.focus();
      return 'edit';
    }
    return 'focus';
  }`;
}

function selectOptionFn(): string {
  return `function(label) {
    const wanted = String(label || '').trim().toLowerCase();
    if (!wanted) return { ok: false, detail: 'option label required' };
    const matchText = (node) => (node.getAttribute('aria-label') || node.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    if (this instanceof HTMLSelectElement) {
      const option = [...this.options].find((item) => {
        const text = (item.label || item.text || item.value || '').trim().toLowerCase();
        return text === wanted || text.includes(wanted);
      });
      if (!option) return { ok: false, detail: 'option not found' };
      this.value = option.value;
      this.dispatchEvent(new Event('input', { bubbles: true }));
      this.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, detail: 'selected ' + (option.label || option.text) };
    }
    const root = this instanceof Element ? this : null;
    if (!root) return { ok: false, detail: 'not an element' };
    const role = (root.getAttribute('role') || '').toLowerCase();
    const findOption = (scope) => [...scope.querySelectorAll('[role="option"], option')].find((opt) => {
      const text = matchText(opt);
      return text === wanted || text.includes(wanted);
    });
    let option = findOption(root);
    if (!option && root.parentElement) option = findOption(root.parentElement);
    if (!option) {
      const expanded = root.getAttribute('aria-expanded');
      if (role === 'listbox' || role === 'combobox' || root instanceof HTMLElement) {
        if (expanded !== 'true') return { ok: false, detail: 'listbox closed', needClick: true };
      }
      return { ok: false, detail: 'option not found' };
    }
    if (option instanceof HTMLElement) {
      option.scrollIntoView({ block: 'nearest' });
      option.click();
    }
    if (option instanceof HTMLOptionElement && option.closest('select')) {
      const select = option.closest('select');
      if (select) {
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    const selected = matchText(option);
    const verified =
      option.getAttribute('aria-selected') === 'true' ||
      option.getAttribute('aria-checked') === 'true' ||
      (option instanceof HTMLOptionElement && option.selected) ||
      selected.includes(wanted);
    return { ok: true, detail: verified ? 'selected ' + selected : 'clicked ' + selected };
  }`;
}

function setCheckedFn(): string {
  return `function(wanted, values) {
    const labels = Array.isArray(values) ? values.map((v) => String(v).trim().toLowerCase()).filter(Boolean) : [];
    const matchText = (node) => (node.getAttribute('aria-label') || node.textContent || '').replace(/\\s+/g, ' ').trim().toLowerCase();
    const setOne = (node, on) => {
      if (node instanceof HTMLInputElement && (node.type === 'checkbox' || node.type === 'radio')) {
        if (node.checked !== on) node.click();
        node.checked = on;
        node.dispatchEvent(new Event('input', { bubbles: true }));
        node.dispatchEvent(new Event('change', { bubbles: true }));
        return node.checked === on;
      }
      const role = (node.getAttribute('role') || '').toLowerCase();
      if (role === 'checkbox' || role === 'radio' || role === 'switch') {
        const now = node.getAttribute('aria-checked') === 'true';
        if (now !== on && node instanceof HTMLElement) node.click();
        const after = node.getAttribute('aria-checked') === 'true';
        return after === on || role === 'radio';
      }
      return false;
    };
    if (labels.length) {
      const scope =
        this.closest('[role="group"], [role="list"], [role="radiogroup"], form, fieldset, .item') ||
        this.parentElement ||
        document;
      const boxes = [...scope.querySelectorAll('[role="checkbox"], input[type="checkbox"]')].filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const style = getComputedStyle(node);
        if (style.display === 'none' || node.getAttribute('aria-hidden') === 'true') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });
      if (!boxes.length) return { ok: false, detail: 'no checkboxes in group' };
      let ok = true;
      for (const box of boxes) {
        const name = matchText(box);
        const should = labels.some((label) => name === label || name.includes(label));
        if (!setOne(box, should)) ok = false;
      }
      const checked = boxes.filter((box) => box.getAttribute('aria-checked') === 'true' || (box instanceof HTMLInputElement && box.checked)).map(matchText);
      return { ok, detail: 'checked: ' + checked.join(', ') };
    }
    const on = wanted !== false;
    const ok = setOne(this, on);
    const state =
      this.getAttribute('aria-checked') ||
      (this instanceof HTMLInputElement ? String(this.checked) : '');
    return { ok, detail: 'checked=' + state };
  }`;
}

function setDateFn(): string {
  return `function(raw) {
    const text = String(raw || '').trim();
    if (!text) return { ok: false, detail: 'date required' };
    const iso = text.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
    const setValue = (el, value) => {
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
      if (descriptor?.set) descriptor.set.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const root = this instanceof Element ? this : null;
    if (!root) return { ok: false, detail: 'not an element' };
    const dateInput =
      (root instanceof HTMLInputElement && root.type === 'date' && root) ||
      root.querySelector?.('input[type="date"]') ||
      root.closest?.('.item, [role="listitem"], label, div')?.querySelector('input[type="date"]');
    if (dateInput instanceof HTMLInputElement) {
      const value = iso ? text : text;
      setValue(dateInput, value);
      return { ok: dateInput.value === value || dateInput.value.length > 0, detail: 'date=' + dateInput.value };
    }
    if (iso) {
      const scope = root.closest('.item, [role="listitem"], form, div') || root.parentElement || root;
      const year = scope.querySelector('input[aria-label*="Year" i], input[name*="year" i], input[placeholder*="YYYY" i]');
      const month = scope.querySelector('input[aria-label*="Month" i], input[name*="month" i], input[placeholder*="MM" i]');
      const day = scope.querySelector('input[aria-label*="Day" i], input[name*="day" i], input[placeholder*="DD" i]');
      if (year instanceof HTMLInputElement) setValue(year, iso[1]);
      if (month instanceof HTMLInputElement) setValue(month, iso[2]);
      if (day instanceof HTMLInputElement) setValue(day, iso[3]);
      if (year || month || day) return { ok: true, detail: 'date parts ' + text };
    }
    if (root instanceof HTMLInputElement || root instanceof HTMLTextAreaElement) {
      setValue(root, text);
      return { ok: true, detail: 'date=' + root.value };
    }
    return { ok: false, detail: 'no date control' };
  }`;
}
