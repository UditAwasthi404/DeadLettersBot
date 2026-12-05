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
  for (let index = 0; index < frames.length; index += 1) {
    const frame = frames[index];
    if (!frame) continue;
    const tree = await readFrame(page, frame, index).catch(() => []);
    nodes.push(...tree);
  }
  return { nodes, signals };
}

export interface RefBox {
  ref: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Viewport boxes for accessibility refs. The ref string is the set-of-marks id. */
export async function refBoxes(page: Page, refs: readonly AxRef[]): Promise<RefBox[]> {
  const boxes: RefBox[] = [];
  const frames = page.frames();
  const grouped = new Map<number, AxRef[]>();
  for (const ref of refs) {
    if (ref.backendNodeId === undefined) continue;
    const list = grouped.get(ref.frameIndex) ?? [];
    list.push(ref);
    grouped.set(ref.frameIndex, list);
  }
  for (const [index, list] of grouped) {
    const frame = frames[index];
    if (!frame) continue;
    const client = await page
      .context()
      .newCDPSession(frame)
      .catch(() => null);
    if (!client) continue;
    try {
      await client.send("DOM.enable").catch(() => {});
      for (const ref of list) {
        if (boxes.length >= 40) break;
        const resolved = (await client
          .send("DOM.resolveNode", { backendNodeId: ref.backendNodeId })
          .catch(() => null)) as { object?: { objectId?: string } } | null;
        const objectId = resolved?.object?.objectId;
        if (!objectId) continue;
        const evaluated = (await client
          .send("Runtime.callFunctionOn", {
            objectId,
            functionDeclaration: `function() {
              const rect = this.getBoundingClientRect();
              return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
            }`,
            returnByValue: true,
          })
          .catch(() => null)) as { result?: { value?: RefBox } } | null;
        const value = evaluated?.result?.value;
        if (!value || value.width < 2 || value.height < 2) continue;
        boxes.push({
          ref: ref.ref,
          x: value.x,
          y: value.y,
          width: value.width,
          height: value.height,
        });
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
        "function(kind, times) { if (!(this instanceof HTMLElement)) return; this.scrollIntoView({ block: 'center' }); if (kind === 'right') { this.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); return; } for (let i = 0; i < times; i += 1) this.click(); }",
      arguments: [{ value: action === "right_click" ? "right" : "left" }, { value: clicks }],
    });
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
  const client = await page.context().newCDPSession(frame);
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
    const hour12 = m12[1]!.padStart(2, "0");
    const minute = m12[2]!;
    const ampm = m12[3]!.toUpperCase();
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
  const minute = m24[2]!;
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
        const option = [...this.options].find((item) => item.label === label || item.value === label || item.text === label);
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
      this.textContent = text;
      this.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
      return 'value';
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
