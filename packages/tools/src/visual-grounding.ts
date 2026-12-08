/**
 * Gated DOM visual grounding.
 *
 * The accessibility tree stays primary. When it is poor or has no refs, collect
 * visible buttons, links, roles, onclick targets, contenteditable hosts, and
 * inputs the tree missed and assign synthetic @vN refs. Numbered boxes and
 * dropping a box that sits inside another are the set-of-marks idea only.
 * No detector weights are downloaded and no OmniParser code is included.
 */

import type { Page } from "playwright";

/** Hint attached when visual marks are returned to the model. */
export const VISUAL_GROUNDING_HINT = "a11y poor; visual marks available";

const VISUAL_REF = /^@v(\d+)$/i;
const MARK_LIMIT = 40;

/** Roles that are controls. Landmarks and prose roles are not marked. */
const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "slider",
  "switch",
  "treeitem",
  "spinbutton",
  "menubutton",
  "disclosure",
  "search",
]);

export interface VisualBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Raw visible candidate from the page. Filtering happens in selectVisualTargets. */
export interface VisualHit extends VisualBox {
  tag: string;
  role: string;
  name: string;
  inputType: string;
  href: boolean;
  onclick: boolean;
  contentEditable: boolean;
  disabled: boolean;
}

/** A synthetic mark the model can click. x/y/width/height are the CSS box. */
export interface VisualTarget extends VisualBox {
  ref: string;
  mark: number;
  role: string;
  name: string;
  tag: string;
  disabled: boolean;
}

/**
 * True when the options flag is set or AGENTOS_VISUAL_GROUNDING=1.
 * Either switch enables the fallback. Default is off.
 */
export function visualGroundingEnabled(
  flag?: boolean,
  env: string | undefined = process.env.AGENTOS_VISUAL_GROUNDING,
): boolean {
  return flag === true || env === "1";
}

/** The fallback runs only for a poor tree or a tree with no interactive refs. */
export function treeNeedsVisualFallback(input: { poor: boolean; refCount: number }): boolean {
  return input.poor || input.refCount === 0;
}

export function parseVisualRef(raw: string): { key: string; index: number } | null {
  const match = VISUAL_REF.exec(raw.trim());
  const digits = match?.[1];
  if (!digits) return null;
  const index = Number(digits);
  if (!Number.isInteger(index) || index < 1 || index > 100) return null;
  return { key: `@v${index}`, index };
}

/** @vN badge id. Accessibility marks stay @eN. */
export function visualMarkRef(mark: number | undefined): string | undefined {
  if (mark === undefined || !Number.isInteger(mark) || mark < 1 || mark > 100) return undefined;
  return `@v${mark}`;
}

export function acceptVisualHit(hit: VisualHit): boolean {
  if (hit.width < 4 || hit.height < 4) return false;
  if (hit.tag === "input" && hit.inputType === "hidden") return false;
  if (hit.onclick || hit.contentEditable) return true;
  if (hit.tag === "button" || hit.tag === "textarea" || hit.tag === "select") return true;
  if (hit.tag === "a" && hit.href) return true;
  if (hit.tag === "input") return true;
  return INTERACTIVE_ROLES.has(hit.role);
}

function area(box: VisualBox): number {
  return Math.max(0, box.width) * Math.max(0, box.height);
}

function intersectionArea(a: VisualBox, b: VisualBox): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return width * height;
}

/** Share of the smaller box that overlaps the other. 1 means one box contains the other. */
function smallerOverlap(a: VisualBox, b: VisualBox): number {
  const denom = Math.min(area(a), area(b));
  if (denom <= 0) return 0;
  return intersectionArea(a, b) / denom;
}

function centerInside(hit: VisualBox, box: VisualBox): boolean {
  const x = hit.x + hit.width / 2;
  const y = hit.y + hit.height / 2;
  return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
}

/**
 * Keep controls the accessibility boxes do not already cover.
 * A smaller box inside a larger one wins, so a button is kept and its wrapper is dropped.
 */
export function selectVisualTargets(
  hits: readonly VisualHit[],
  occupied: readonly VisualBox[] = [],
  limit = MARK_LIMIT,
): VisualTarget[] {
  const cap = Math.max(0, Math.min(MARK_LIMIT, limit));
  const usable = hits.filter(
    (hit) => acceptVisualHit(hit) && !occupied.some((box) => centerInside(hit, box)),
  );
  const ranked = [...usable].sort((a, b) => area(a) - area(b) || a.y - b.y || a.x - b.x);
  const kept: VisualHit[] = [];
  for (const hit of ranked) {
    if (kept.some((box) => smallerOverlap(hit, box) > 0.6)) continue;
    kept.push(hit);
    if (kept.length >= cap) break;
  }
  kept.sort((a, b) => a.y - b.y || a.x - b.x || a.name.localeCompare(b.name));
  return kept.slice(0, cap).map((hit, index) => ({
    ref: `@v${index + 1}`,
    mark: index + 1,
    role: hit.role,
    name: hit.name,
    tag: hit.tag,
    x: Math.round(hit.x),
    y: Math.round(hit.y),
    width: Math.round(hit.width),
    height: Math.round(hit.height),
    disabled: hit.disabled,
  }));
}

export function visualTargetsToMarks(targets: readonly VisualTarget[]): Array<VisualBox & { ref: string }> {
  return targets.map((target) => ({
    ref: target.ref,
    x: target.x,
    y: target.y,
    width: target.width,
    height: target.height,
  }));
}

/** Click points for the model. x/y are the box center in CSS pixels (css-scale screenshots). */
export function visualElementsForModel(targets: readonly VisualTarget[]): Array<Record<string, unknown>> {
  return targets.map((target) => ({
    ref: target.ref,
    mark: target.mark,
    role: target.role,
    name: target.name,
    x: Math.round(target.x + target.width / 2),
    y: Math.round(target.y + target.height / 2),
    ...(target.disabled ? { disabled: true } : {}),
  }));
}

/**
 * Collect visible DOM controls and assign @vN refs.
 * `occupied` boxes are accessibility refs already on screen; their controls are skipped.
 */
export async function visualGrounding(
  page: Page,
  occupied: readonly VisualBox[] = [],
): Promise<VisualTarget[]> {
  return selectVisualTargets(await collectVisualHits(page), occupied);
}

/**
 * Find a painted target again among fresh hits: same tag, role, and name, closest
 * to its old box. The page can scroll or reflow between the screenshot and the click.
 */
export function matchVisualTarget(
  previous: VisualTarget,
  hits: readonly VisualHit[],
): VisualBox | null {
  const same = hits.filter(
    (hit) =>
      acceptVisualHit(hit) &&
      hit.tag === previous.tag &&
      hit.role === previous.role &&
      hit.name === previous.name,
  );
  const cx = previous.x + previous.width / 2;
  const cy = previous.y + previous.height / 2;
  const cost = (hit: VisualHit) =>
    Math.hypot(hit.x + hit.width / 2 - cx, hit.y + hit.height / 2 - cy) +
    Math.abs(hit.width - previous.width) +
    Math.abs(hit.height - previous.height);
  let best: VisualHit | null = null;
  for (const hit of same) if (!best || cost(hit) < cost(best)) best = hit;
  return best ? { x: best.x, y: best.y, width: best.width, height: best.height } : null;
}

/** Current box for a painted @vN target, or null when it is gone or off screen. */
export async function refreshVisualTarget(
  page: Page,
  previous: VisualTarget,
): Promise<VisualBox | null> {
  return matchVisualTarget(previous, await collectVisualHits(page));
}

async function collectVisualHits(page: Page): Promise<VisualHit[]> {
  return page.evaluate((): VisualHit[] => {
    const selector = [
      "button",
      "a[href]",
      "input:not([type='hidden'])",
      "textarea",
      "select",
      "[role]",
      "[onclick]",
      "[contenteditable]",
    ].join(",");
    const preferredRoles = new Set([
      "button",
      "link",
      "textbox",
      "searchbox",
      "checkbox",
      "radio",
      "combobox",
      "listbox",
      "option",
      "menuitem",
      "tab",
      "slider",
      "switch",
      "spinbutton",
      "search",
    ]);
    const seen = new Set<HTMLElement>();
    const primary: VisualHit[] = [];
    const extra: VisualHit[] = [];

    const nameOf = (node: HTMLElement): string => {
      const aria = node.getAttribute("aria-label");
      if (aria?.trim()) return aria.trim().slice(0, 80);
      const labelledby = node.getAttribute("aria-labelledby");
      if (labelledby) {
        const parts: string[] = [];
        for (const id of labelledby.split(/\s+/)) {
          if (!id) continue;
          const label = document.getElementById(id);
          const text = (label?.textContent || "").replace(/\s+/g, " ").trim();
          if (text) parts.push(text);
        }
        const joined = parts.join(" ").trim();
        if (joined) return joined.slice(0, 80);
      }
      const text = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
      if (text) return text.slice(0, 80);
      const fallback =
        node.getAttribute("placeholder") ||
        node.getAttribute("title") ||
        node.getAttribute("alt") ||
        node.getAttribute("name") ||
        "";
      return fallback.trim().slice(0, 80);
    };

    const roleOf = (node: HTMLElement): string => {
      const explicit = node.getAttribute("role");
      if (explicit?.trim()) return explicit.trim().toLowerCase();
      const tag = node.tagName.toLowerCase();
      if (tag === "a") return "link";
      if (tag === "button") return "button";
      if (tag === "textarea") return "textbox";
      if (tag === "select") return "combobox";
      if (tag === "input") {
        const type = (node.getAttribute("type") || "text").toLowerCase();
        if (type === "checkbox") return "checkbox";
        if (type === "radio") return "radio";
        if (type === "button" || type === "submit" || type === "reset") return "button";
        return "textbox";
      }
      if (node.hasAttribute("onclick")) return "button";
      if (node.isContentEditable) return "textbox";
      return tag;
    };

    const editableHost = (node: HTMLElement): boolean => {
      if (!node.isContentEditable) return false;
      const attr = node.getAttribute("contenteditable");
      return attr !== null && attr.toLowerCase() !== "false";
    };

    const preferred = (node: HTMLElement): boolean => {
      const tag = node.tagName.toLowerCase();
      if (tag === "button" || tag === "textarea" || tag === "select" || tag === "input") return true;
      if (tag === "a" && node.hasAttribute("href")) return true;
      if (node.hasAttribute("onclick") || editableHost(node)) return true;
      return preferredRoles.has((node.getAttribute("role") || "").toLowerCase());
    };

    const toHit = (node: HTMLElement): VisualHit | null => {
      if (node.closest("#__kitty_marks, #__agentos_marks, #__agentos_cursor")) return null;
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") {
        return null;
      }
      if (Number(style.opacity) === 0) return null;
      const rect = node.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return null;
      if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) {
        return null;
      }
      const tag = node.tagName.toLowerCase();
      const inputType = tag === "input" ? (node.getAttribute("type") || "text").toLowerCase() : "";
      if (inputType === "hidden") return null;
      const disabled =
        node.getAttribute("aria-disabled") === "true" ||
        ((node instanceof HTMLButtonElement ||
          node instanceof HTMLInputElement ||
          node instanceof HTMLTextAreaElement ||
          node instanceof HTMLSelectElement) &&
          node.disabled);
      return {
        tag,
        role: roleOf(node),
        name: nameOf(node),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        inputType,
        href: tag === "a" && node.hasAttribute("href"),
        onclick: node.hasAttribute("onclick"),
        contentEditable: editableHost(node),
        disabled,
      };
    };

    const visit = (root: ParentNode): void => {
      for (const node of Array.from(root.querySelectorAll(selector))) {
        if (!(node instanceof HTMLElement) || seen.has(node)) continue;
        seen.add(node);
        const hit = toHit(node);
        if (!hit) continue;
        if (preferred(node)) primary.push(hit);
        else extra.push(hit);
      }
      for (const host of Array.from(root.querySelectorAll("*"))) {
        if (host instanceof HTMLElement && host.shadowRoot) visit(host.shadowRoot);
      }
    };

    visit(document);
    return primary.concat(extra).slice(0, 200);
  });
}
