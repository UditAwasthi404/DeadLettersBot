import type { Page, Request } from "playwright";
import { SEMANTIC_MUTATION_ATTRIBUTES, isTelemetryOrBeaconUrl } from "./change-observation.ts";
import { placeMarksNonOverlapping } from "./mark-placement.ts";

const DISMISS =
  /^(accept all|accept cookies|accept|agree|allow all|got it|no thanks|reject all|only essential|not now|close|dismiss)$/i;

export async function readerText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const root = document.querySelector("article, main, [role='main']") ?? document.body;
    const clone = root.cloneNode(true) as HTMLElement;
    for (const node of Array.from(
      clone.querySelectorAll("nav, script, style, noscript, footer, aside, form"),
    )) {
      node.remove();
    }
    return (clone.innerText || "")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  });
}

type NeedleState = "visible" | "scrolled" | "missing";

/**
 * Finds the needle (case and whitespace insensitive) in rendered text. A match is
 * visible only when its own text boxes show on screen: not clipped away by a
 * scroll pane, not hidden or transparent, and more than a sliver. A whole element
 * box is never used, so a tall paragraph whose top is on screen does not count.
 * With jump set, a rendered match that is off screen is scrolled to directly.
 */
async function seekNeedle(page: Page, needle: string, jump: boolean): Promise<NeedleState> {
  const words = needle.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "missing";
  return page.evaluate(
    ({ words, jump }) => {
      const body = document.body;
      if (!body) return "missing";
      const skipped = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA"]);
      const nodes: Text[] = [];
      const starts: number[] = [];
      let text = "";
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          for (let el = node.parentElement; el && el !== body; el = el.parentElement) {
            if (
              skipped.has(el.tagName) ||
              el.id === "__kitty_marks" ||
              el.id === "__agentos_marks"
            ) {
              return NodeFilter.FILTER_REJECT;
            }
          }
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const data = (node as Text).data;
        if (!data) continue;
        nodes.push(node as Text);
        starts.push(text.length);
        text += data;
      }
      if (!nodes.length) return "missing";
      const nodeAt = (offset: number): number => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if ((starts[mid] ?? 0) <= offset) lo = mid;
          else hi = mid - 1;
        }
        return lo;
      };
      const rootStyle = getComputedStyle(document.documentElement);
      // Body overflow belongs to the viewport unless the root already clips.
      const bodyClips = rootStyle.overflowX !== "visible" || rootStyle.overflowY !== "visible";
      type Box = { left: number; top: number; right: number; bottom: number };
      const clipBox = (holder: Element | null): Box | null => {
        if (!holder || getComputedStyle(holder).visibility !== "visible") return null;
        const box: Box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
        for (
          let el: Element | null = holder;
          el && el !== document.documentElement;
          el = el.parentElement
        ) {
          const style = getComputedStyle(el);
          if (style.opacity === "0" || style.getPropertyValue("content-visibility") === "hidden")
            return null;
          if (/^inset\((50|100)%/.test(style.clipPath) || style.clip === "rect(0px, 0px, 0px, 0px)")
            return null;
          const clipsX = style.overflowX !== "visible";
          const clipsY = style.overflowY !== "visible";
          if ((clipsX || clipsY) && (el !== body || bodyClips)) {
            const rect = el.getBoundingClientRect();
            if (clipsX) {
              box.left = Math.max(box.left, rect.left);
              box.right = Math.min(box.right, rect.right);
            }
            if (clipsY) {
              box.top = Math.max(box.top, rect.top);
              box.bottom = Math.min(box.bottom, rect.bottom);
            }
          }
          if (style.position === "fixed") break;
        }
        return box;
      };
      const shows = (rect: DOMRect, box: Box): boolean => {
        const width = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
        const height = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
        return width >= 2 && height >= 2 && height >= rect.height / 2;
      };
      const escaped = words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const pattern = new RegExp(escaped.join("\\s+"), "giu");
      let below: Range | null = null;
      let above: Range | null = null;
      for (let hit = pattern.exec(text); hit; hit = pattern.exec(text)) {
        const end = hit.index + hit[0].length;
        const first = nodeAt(hit.index);
        const last = nodeAt(end - 1);
        for (let index = first; index <= last; index += 1) {
          const node = nodes[index];
          const start = starts[index] ?? 0;
          if (!node) continue;
          const from = index === first ? hit.index - start : 0;
          const to = index === last ? end - start : node.data.length;
          if (to <= from || !node.data.slice(from, to).trim()) continue;
          const box = clipBox(node.parentElement);
          if (!box) continue;
          const range = document.createRange();
          range.setStart(node, from);
          range.setEnd(node, to);
          const rects = Array.from(range.getClientRects()).filter(
            (r) => r.width >= 1 && r.height >= 1,
          );
          if (!rects.length) continue;
          if (rects.some((rect) => shows(rect, box))) return "visible";
          const rect = rects[0];
          // Text parked at negative page coordinates (an off-screen a11y trick) cannot be scrolled to.
          if (!rect || rect.right + scrollX <= 0 || rect.bottom + scrollY <= 0) continue;
          if (rect.top >= 0) below ??= range;
          else above ??= range;
          break;
        }
      }
      const goal = below ?? above;
      if (!goal || !jump) return "missing";
      // Scroll panes from the inside out, then the window; overflow:hidden is never scrolled.
      for (let el = goal.startContainer.parentElement; el && el !== body; el = el.parentElement) {
        const style = getComputedStyle(el);
        const scrollsY =
          /auto|scroll|overlay/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
        const scrollsX =
          /auto|scroll|overlay/.test(style.overflowX) && el.scrollWidth > el.clientWidth;
        if (!scrollsY && !scrollsX) continue;
        const pane = el.getBoundingClientRect();
        const now = goal.getBoundingClientRect();
        el.scrollTo({
          top: scrollsY
            ? el.scrollTop + (now.top + now.bottom - pane.top - pane.bottom) / 2
            : el.scrollTop,
          left:
            scrollsX && (now.right > pane.right || now.left < pane.left)
              ? el.scrollLeft + now.left - pane.left - 16
              : el.scrollLeft,
          behavior: "instant",
        });
      }
      const now = goal.getBoundingClientRect();
      window.scrollTo({
        top: scrollY + (now.top + now.bottom - innerHeight) / 2,
        left: now.right > innerWidth || now.left < 0 ? scrollX + now.left - 16 : scrollX,
        behavior: "instant",
      });
      return "scrolled";
    },
    { words, jump },
  );
}

export async function scrollUntil(
  page: Page,
  needle: string,
): Promise<{ ok: boolean; scrolls: number }> {
  let jumps = 0;
  for (let scrolls = 0; scrolls <= 12; scrolls += 1) {
    const state = await seekNeedle(page, needle, jumps < 3);
    if (state === "visible") return { ok: true, scrolls };
    if (state === "scrolled") {
      jumps += 1;
      await page.waitForTimeout(60);
      continue;
    }
    // Prefer the largest on-screen scroller, especially under the viewport center
    // (virtualized feeds / sidebars beat documentElement-first).
    // A maxed nested pane stays the top candidate, but its scrollTop does not change.
    // Try the next candidate, then the window, instead of repeating that no-op.
    await page.evaluate(() => {
      const cx = window.innerWidth / 2;
      const cy = window.innerHeight / 2;
      const under = document.elementFromPoint(cx, cy);
      const chain: HTMLElement[] = [];
      let node: Element | null = under;
      while (node) {
        if (node instanceof HTMLElement) chain.push(node);
        node = node.parentElement;
      }
      const candidates = Array.from(document.querySelectorAll<HTMLElement>("*")).filter((el) => {
        const style = getComputedStyle(el);
        if (style.overflowY === "visible" && style.overflow === "visible") return false;
        return el.scrollHeight > el.clientHeight + 24;
      });
      const score = (el: HTMLElement): number => {
        const rect = el.getBoundingClientRect();
        const onScreen =
          rect.bottom > 0 &&
          rect.right > 0 &&
          rect.top < window.innerHeight &&
          rect.left < window.innerWidth;
        if (!onScreen) return -1;
        const room = el.scrollHeight - el.clientHeight;
        const centerBias = chain.includes(el) ? 10_000 : 0;
        return room + centerBias;
      };
      candidates.sort((a, b) => score(b) - score(a));
      const ranked = candidates.filter((el) => score(el) > 0);
      // Instant: with CSS smooth scrolling, scrollTop would not have moved yet when re-read.
      const nudge = (el: HTMLElement): boolean => {
        const before = el.scrollTop;
        el.scrollBy({ top: 480, behavior: "instant" });
        return el.scrollTop > before + 0.5;
      };
      if (ranked[0] && nudge(ranked[0])) return;
      if (ranked[1] && nudge(ranked[1])) return;
      window.scrollBy({ top: 640, behavior: "instant" });
    });
    await page.waitForTimeout(60);
  }
  return { ok: false, scrolls: 12 };
}

export async function waitForText(page: Page, needle: string, timeout = 4_000): Promise<boolean> {
  try {
    await page.getByText(needle, { exact: false }).first().waitFor({ state: "visible", timeout });
    return true;
  } catch {
    return false;
  }
}

export async function dismissOverlays(page: Page): Promise<string[]> {
  const names = await page.evaluate(() => {
    const hits: string[] = [];
    for (const node of Array.from(document.querySelectorAll("button, [role='button']"))) {
      if (!(node instanceof HTMLElement)) continue;
      const name = (node.getAttribute("aria-label") || node.textContent || "")
        .replace(/\s+/g, " ")
        .trim();
      const layer = node.closest(
        "[role='dialog'], [role='alertdialog'], [role='banner'], #banner, [data-overlay]",
      );
      const fixed =
        getComputedStyle(node).position === "fixed" ||
        (node.parentElement && getComputedStyle(node.parentElement).position === "fixed");
      if (name && (layer || fixed)) hits.push(name);
    }
    return hits;
  });
  const dismissed: string[] = [];
  for (const name of names) {
    if (!DISMISS.test(name)) continue;
    const button = page.getByRole("button", { name, exact: true }).first();
    if ((await button.count()) === 0) continue;
    await button.click({ timeout: 1_500 }).catch(() => {});
    dismissed.push(name);
  }
  return dismissed;
}

export async function extractTables(page: Page): Promise<string[][]> {
  return page.evaluate(() => {
    const rows: string[][] = [];
    for (const row of Array.from(document.querySelectorAll("table tr, [role='row']"))) {
      const cells = Array.from(row.querySelectorAll("th, td, [role='cell'], [role='columnheader']"))
        .map((cell) => (cell.textContent || "").replace(/\s+/g, " ").trim())
        .filter(Boolean);
      if (cells.length) rows.push(cells);
    }
    return rows.slice(0, 40);
  });
}

export interface MarkBox {
  /** Accessibility ref, for example @e12. The badge text is this id. */
  ref: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional ARIA role for A4 color coding. */
  role?: string;
}

/** Normalize element refs to ChatGPT-style @eN badge text. */
export function badgeRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("@")) return trimmed;
  if (/^e\d+$/i.test(trimmed)) return `@${trimmed}`;
  return trimmed;
}

/** Build mark boxes from interactive element geometry (cap 40). */
export function markBoxesFromElements(
  elements: ReadonlyArray<{
    ref: string;
    x: number;
    y: number;
    width: number;
    height: number;
    disabled?: boolean;
    offscreen?: boolean;
    role?: string;
  }>,
): MarkBox[] {
  const out: MarkBox[] = [];
  for (const element of elements) {
    if (out.length >= 40) break;
    if (element.disabled || element.offscreen) continue;
    if (element.width < 2 || element.height < 2) continue;
    out.push({
      ref: badgeRef(element.ref),
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
      ...(element.role ? { role: element.role } : {}),
    });
  }
  return out;
}

/** Remove any painted mark overlay (both legacy ids). */
export async function clearMarkOverlay(page: Page): Promise<void> {
  await page
    .evaluate(() => {
      document.getElementById("__kitty_marks")?.remove();
      document.getElementById("__agentos_marks")?.remove();
    })
    .catch(() => {});
}

/**
 * Paint high-contrast @eN dots on interactive boxes (ChatGPT-style set-of-marks).
 * A4: non-overlapping badge placement + role color coding.
 * Badges are pointer-events:none so they never steal clicks.
 */
export async function paintMarks(page: Page, boxes: readonly MarkBox[]): Promise<number> {
  const viewport = page.viewportSize() ?? { width: 1280, height: 720 };
  const placed = placeMarksNonOverlapping(
    boxes.slice(0, 40).map((box) => ({
      ref: badgeRef(box.ref),
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      role: box.role,
    })),
    viewport,
    40,
  );
  const marks = placed.map((box) => ({
    ref: box.ref,
    x: box.badgeX,
    y: box.badgeY,
    width: box.width,
    height: box.height,
    color: box.color,
  }));
  return page.evaluate((items) => {
    document.getElementById("__kitty_marks")?.remove();
    document.getElementById("__agentos_marks")?.remove();
    const layer = document.createElement("div");
    layer.id = "__kitty_marks";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
    for (const item of items) {
      const badge = document.createElement("div");
      badge.textContent = item.ref;
      // High-contrast numbered dots; color encodes role (A4).
      badge.style.cssText = [
        `position:absolute`,
        `left:${Math.max(0, item.x)}px`,
        `top:${Math.max(0, item.y)}px`,
        `min-width:22px`,
        `height:22px`,
        `padding:0 5px`,
        `border-radius:999px`,
        `background:${item.color || "#ff3b30"}`,
        `color:#fff`,
        `font:800 11px/22px ui-sans-serif,system-ui,sans-serif`,
        `text-align:center`,
        `box-shadow:0 0 0 2px #fff,0 1px 4px rgba(0,0,0,.55)`,
        `white-space:nowrap`,
      ].join(";");
      layer.appendChild(badge);
    }
    document.documentElement.appendChild(layer);
    return layer.childElementCount;
  }, marks);
}

/**
 * Paint marks, run a screenshot capture callback, leave marks on for agent-watch VNC.
 * Returns how many badges were painted.
 */
export async function paintMarksForShot(page: Page, boxes: readonly MarkBox[]): Promise<number> {
  if (!boxes.length) {
    await clearMarkOverlay(page);
    return 0;
  }
  return paintMarks(page, boxes);
}

/**
 * Wait until semantic DOM state has been quiet, non-telemetry requests have settled,
 * and one animation frame has painted. Hard-capped at 750ms by default so blinking
 * cursors, ad carousels, or analytics long-polls never starve the agent.
 */
export async function settlePage(
  page: Page,
  capMs = 750,
  quietMs = 80,
): Promise<{ why: "quiet" | "cap" | "error"; ms: number }> {
  const started = Date.now();
  const effectiveCapMs = Math.max(40, capMs);
  await page
    .evaluate((attrFilter) => {
      const view = window as Window & {
        __kittySettle?: { last: number; stop: () => void };
      };
      view.__kittySettle?.stop();
      const holder = { last: performance.now() };
      const observer = new MutationObserver(() => {
        holder.last = performance.now();
      });
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [...attrFilter],
        characterData: true,
      });
      view.__kittySettle = {
        get last() {
          return holder.last;
        },
        stop: () => observer.disconnect(),
      };
    }, SEMANTIC_MUTATION_ATTRIBUTES)
    .catch(() => {});
  const trackedRequests = new Set<Request>();
  const startRequest = (req: Request) => {
    if (isTelemetryOrBeaconUrl(req.url(), req.resourceType())) return;
    trackedRequests.add(req);
  };
  const finishRequest = (req: Request) => {
    trackedRequests.delete(req);
  };
  page.on("request", startRequest);
  page.on("requestfinished", finishRequest);
  page.on("requestfailed", finishRequest);
  let why: "quiet" | "cap" | "error" = "cap";
  try {
    const deadline = Date.now() + effectiveCapMs;
    while (Date.now() < deadline) {
      const idle = await page
        .evaluate(() => {
          const view = window as Window & { __kittySettle?: { last: number } };
          const last = view.__kittySettle?.last;
          return typeof last === "number" ? performance.now() - last : 0;
        })
        .catch(() => 0);
      if (idle >= quietMs && trackedRequests.size === 0) {
        await page
          .evaluate(
            () =>
              new Promise<void>((resolve) => {
                const timer = setTimeout(resolve, 40);
                requestAnimationFrame(() => {
                  clearTimeout(timer);
                  resolve();
                });
              }),
          )
          .catch(() => {});
        why = "quiet";
        break;
      }
      await page.waitForTimeout(25).catch(() => {});
    }
  } catch {
    why = "error";
  } finally {
    page.off("request", startRequest);
    page.off("requestfinished", finishRequest);
    page.off("requestfailed", finishRequest);
    await page
      .evaluate(() => {
        const view = window as Window & { __kittySettle?: { stop: () => void } };
        view.__kittySettle?.stop();
      })
      .catch(() => {});
  }
  return { why, ms: Date.now() - started };
}

export const waitForSettle = settlePage;

export async function setZoom(page: Page, percent: number): Promise<number> {
  const scale = Math.min(200, Math.max(50, percent)) / 100;
  await page.evaluate((value) => {
    document.documentElement.style.zoom = String(value);
  }, scale);
  return scale;
}

export async function readClipboard(page: Page): Promise<string> {
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .catch(() => {});
  return page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return "";
    }
  });
}

export async function writeClipboard(page: Page, text: string): Promise<boolean> {
  await page
    .context()
    .grantPermissions(["clipboard-read", "clipboard-write"])
    .catch(() => {});
  return page.evaluate(async (value) => {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }, text);
}
