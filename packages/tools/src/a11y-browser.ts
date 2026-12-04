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

const STATE_PROPS = new Set(["focused", "disabled", "checked", "expanded", "selected", "pressed"]);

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
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (!frame) continue;
    const tree = await readFrame(page, frame, index).catch(() => []);
    nodes.push(...tree);
  }
  return { nodes, signals };
}

export async function snapshotPage(
  page: Page,
  options: { page?: number; expandRef?: string; snapshotId?: string } = {},
): Promise<AxSnapshot> {
  const { nodes, signals } = await readPageTree(page);
  return buildSnapshot(nodes, { ...options, signals });
}

export async function actOnRef(
  page: Page,
  ref: AxRef,
  action: "click" | "double_click" | "right_click" | "type" | "select" | "focus" | "scroll",
  text = "",
): Promise<void> {
  const frame = page.frames()[ref.frameIndex] ?? page.mainFrame();
  if (ref.backendNodeId === undefined) throw new Error("STALE_REF: element has no backend node");
  const client = await page.context().newCDPSession(frame);
  try {
    await client.send("DOM.enable").catch(() => {});
    const resolved = (await client.send("DOM.resolveNode", {
      backendNodeId: ref.backendNodeId,
    })) as { object?: { objectId?: string } };
    const objectId = resolved.object?.objectId;
    if (!objectId) throw new Error("STALE_REF: element is gone");
    if (action === "type" || action === "select") {
      const wrote = (await client.send("Runtime.callFunctionOn", {
        objectId,
        functionDeclaration: typeFn(action),
        arguments: [{ value: text }],
        returnByValue: true,
      })) as { result?: { value?: string } };
      if (wrote.result?.value === "focus") await frame.page().keyboard.insertText(text);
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
    const clicks = action === "double_click" ? 2 : 1;
    await client.send("Runtime.callFunctionOn", {
      objectId,
      functionDeclaration:
        "function(kind, times) { if (!(this instanceof HTMLElement)) return; if (kind === 'right') { this.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); return; } for (let i = 0; i < times; i += 1) this.click(); }",
      arguments: [{ value: action === "right_click" ? "right" : "left" }, { value: clicks }],
    });
  } finally {
    await client.detach().catch(() => {});
  }
}

export async function captureJpeg(page: Page): Promise<{ data: string; bytes: number }> {
  const buffer = await page.screenshot({ type: "jpeg", quality: 40, scale: "css", timeout: 5_000 });
  const data = buffer.toString("base64");
  return { data, bytes: data.length };
}

async function readFrame(page: Page, frame: Frame, frameIndex: number): Promise<AxInput[]> {
  const client = await page.context().newCDPSession(frame);
  try {
    await client.send("Accessibility.enable").catch(() => {});
    const tree = (await client.send("Accessibility.getFullAXTree")) as { nodes?: CdpAxNode[] };
    const raw = tree.nodes ?? [];
    const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
    const draft = raw.map((node) => ({
      node,
      role: normalizeRole(axString(node.role)),
      states: statesOf(node),
    }));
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

function statesOf(node: CdpAxNode): string[] {
  const states: string[] = [];
  for (const prop of node.properties ?? []) {
    if (!STATE_PROPS.has(prop.name)) continue;
    if (prop.value?.value === true || prop.value?.value === "true") states.push(prop.name);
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

function typeFn(action: "type" | "select"): string {
  if (action === "select") {
    return "function(label) { if (!(this instanceof HTMLSelectElement)) return 'miss'; const option = [...this.options].find((item) => item.label === label || item.value === label || item.text === label); if (!option) return 'miss'; this.value = option.value; this.dispatchEvent(new Event('change', { bubbles: true })); return 'value'; }";
  }
  return "function(text) { if (!(this instanceof HTMLElement)) return 'miss'; this.focus(); if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) { this.value = text; this.dispatchEvent(new Event('input', { bubbles: true })); return 'value'; } return 'focus'; }";
}
