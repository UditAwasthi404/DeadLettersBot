import type { Page } from "playwright";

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

export async function scrollUntil(
  page: Page,
  needle: string,
): Promise<{ ok: boolean; scrolls: number }> {
  for (let scrolls = 0; scrolls <= 12; scrolls += 1) {
    const visible = await page
      .getByText(needle, { exact: false })
      .first()
      .isVisible()
      .catch(() => false);
    if (visible) return { ok: true, scrolls };
    await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>("*"));
      const box = nodes.find(
        (el) =>
          el.scrollHeight > el.clientHeight + 24 && getComputedStyle(el).overflowY !== "visible",
      );
      if (box) box.scrollTop += 480;
      else window.scrollBy(0, 640);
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
}

/** Paint @eN badges on the boxes of the current accessibility refs. */
export async function paintMarks(page: Page, boxes: readonly MarkBox[]): Promise<number> {
  const marks = boxes.slice(0, 40).map((box) => ({
    ref: box.ref,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
  }));
  return page.evaluate((items) => {
    document.getElementById("__kitty_marks")?.remove();
    document.getElementById("__agentos_marks")?.remove();
    const layer = document.createElement("div");
    layer.id = "__kitty_marks";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
    for (const item of items) {
      if (item.width < 2 || item.height < 2) continue;
      if (item.y + item.height < 0 || item.y > innerHeight) continue;
      const badge = document.createElement("div");
      badge.textContent = item.ref;
      badge.style.cssText = `position:absolute;left:${item.x}px;top:${Math.max(0, item.y)}px;min-width:28px;height:16px;padding:0 3px;border-radius:8px;background:#b4a7f5;color:#14111f;font:700 10px sans-serif;line-height:16px;text-align:center;`;
      layer.appendChild(badge);
    }
    document.documentElement.appendChild(layer);
    return layer.childElementCount;
  }, marks);
}

/**
 * Wait until the DOM has been quiet and no request is in flight.
 * The wait is capped so a long-poll cannot stall the agent.
 */
export async function settlePage(
  page: Page,
  capMs = 800,
  quietMs = 80,
): Promise<{ why: "quiet" | "cap" | "error"; ms: number }> {
  const started = Date.now();
  await page
    .evaluate(() => {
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
        characterData: true,
      });
      view.__kittySettle = {
        get last() {
          return holder.last;
        },
        stop: () => observer.disconnect(),
      };
    })
    .catch(() => {});
  let pending = 0;
  const startRequest = () => {
    pending += 1;
  };
  const finishRequest = () => {
    pending = Math.max(0, pending - 1);
  };
  page.on("request", startRequest);
  page.on("requestfinished", finishRequest);
  page.on("requestfailed", finishRequest);
  let why: "quiet" | "cap" | "error" = "cap";
  try {
    const deadline = Date.now() + capMs;
    while (Date.now() < deadline) {
      const idle = await page
        .evaluate(() => {
          const view = window as Window & { __kittySettle?: { last: number } };
          const last = view.__kittySettle?.last;
          return typeof last === "number" ? performance.now() - last : 0;
        })
        .catch(() => 0);
      if (idle >= quietMs && pending === 0) {
        why = "quiet";
        break;
      }
      await page.waitForTimeout(40).catch(() => {});
    }
  } catch {
    why = "error";
  } finally {
    page.off("request", startRequest);
    page.off("requestfinished", finishRequest);
    page.off("requestfailed", finishRequest);
  }
  return { why, ms: Date.now() - started };
}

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
