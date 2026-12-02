/** In-memory page used by the computer-use eval. No browser and no network. */

import { type ScreenGeometry, type TargetElement, legacyCollectorSees } from "./computer-use.ts";

export interface DeskNode {
  id: string;
  role: string;
  name: string;
  selector: string;
  x: number;
  y: number;
  width: number;
  height: number;
  iconOnly?: boolean;
  disabled?: boolean;
  shadow?: boolean;
  overlay?: boolean;
  appearAt?: number;
  hidden?: boolean;
  value?: string;
  onClick?: (desk: FakeDesktop) => void;
}

export interface DeskOptions {
  url: string;
  text?: string;
  viewport?: { width: number; height: number };
  deviceScaleFactor?: number;
  /** Screenshot size. Width 0 means the JPEG size could not be read. */
  image?: { width: number; height: number };
  chrome?: { x: number; y: number };
  nodes: DeskNode[];
}

export class FakeDesktop {
  clock = 0;
  scrollY = 0;
  url: string;
  text: string;
  visual = 1;
  passwordTyped = false;
  viewport: { width: number; height: number };
  dpr: number;
  image: { width: number; height: number };
  chrome: { x: number; y: number };
  nodes: DeskNode[];
  clicks: Array<{ x: number; y: number; hit: string | null; screen: { x: number; y: number } }> =
    [];

  constructor(options: DeskOptions) {
    this.url = options.url;
    this.text = options.text ?? "";
    this.viewport = options.viewport ?? { width: 1280, height: 800 };
    this.dpr = options.deviceScaleFactor ?? 1;
    this.image = options.image ?? { width: this.viewport.width, height: this.viewport.height };
    this.chrome = options.chrome ?? { x: 0, y: 0 };
    this.nodes = options.nodes;
  }

  advance(ms: number): void {
    this.clock += ms;
  }

  geometry(): ScreenGeometry {
    return {
      imageWidth: this.image.width,
      imageHeight: this.image.height,
      viewportWidth: this.viewport.width,
      viewportHeight: this.viewport.height,
      deviceScaleFactor: this.dpr,
    };
  }

  elements(mode: "legacy" | "full"): TargetElement[] {
    const shown = this.nodes.filter((node) => this.shown(node));
    const picked =
      mode === "legacy"
        ? shown.filter((node) => legacyCollectorSees(node) && this.inView(node))
        : shown;
    return picked.map((node, index) => ({
      ref: `e${index + 1}`,
      role: node.role,
      name: node.name,
      selector: node.selector,
      x: node.x,
      y: node.y - this.scrollY,
      width: node.width,
      height: node.height,
      iconOnly: Boolean(node.iconOnly),
      disabled: Boolean(node.disabled),
      ...(node.overlay ? { overlay: true } : {}),
      ...(!this.inView(node) ? { offscreen: true } : {}),
    }));
  }

  click(x: number, y: number, screen: { x: number; y: number }): string | null {
    const hit = this.hitTest(x, y);
    this.clicks.push({ x, y, hit: hit?.id ?? null, screen });
    if (!hit) return null;
    hit.onClick?.(this);
    this.visual += 1;
    return hit.id;
  }

  typeInto(node: DeskNode, text: string): void {
    if (/password|passcode/i.test(node.name)) this.passwordTyped = true;
    node.value = text;
    this.visual += 1;
  }

  scrollBy(dy: number): void {
    this.scrollY = Math.max(0, this.scrollY + dy);
    this.visual += 1;
  }

  nodeByElement(element: TargetElement | null | undefined): DeskNode | undefined {
    if (!element) return undefined;
    return this.nodes.find(
      (node) =>
        node.selector === element.selector && node.name === element.name && this.shown(node),
    );
  }

  private shown(node: DeskNode): boolean {
    return !node.hidden && (node.appearAt ?? 0) <= this.clock;
  }

  private inView(node: DeskNode): boolean {
    const top = node.y - this.scrollY;
    return (
      top + node.height > 0 &&
      top < this.viewport.height &&
      node.x + node.width > 0 &&
      node.x < this.viewport.width
    );
  }

  private hitTest(x: number, y: number): DeskNode | null {
    const hits = this.nodes.filter((node) => {
      if (!this.shown(node) || !this.inView(node)) return false;
      const top = node.y - this.scrollY;
      return x >= node.x && x < node.x + node.width && y >= top && y < top + node.height;
    });
    const overlays = hits.filter((node) => node.overlay);
    const pool = overlays.length > 0 ? overlays : hits;
    return pool[pool.length - 1] ?? null;
  }
}
