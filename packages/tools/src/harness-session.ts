import type { Page } from "playwright";

const DISMISS =
  /^(accept all|accept cookies|accept|agree|allow all|got it|no thanks|reject all|only essential|not now|close|dismiss)$/i;

export async function readerText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const root = document.querySelector("article, main, [role='main']") ?? document.body;
    const clone = root.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("nav, script, style, noscript, footer, aside, form").forEach((node) => {
      node.remove();
    });
    return (clone.innerText || "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  });
}

export async function scrollUntil(
  page: Page,
  needle: string,
): Promise<{ ok: boolean; scrolls: number }> {
  for (let scrolls = 0; scrolls <= 12; scrolls += 1) {
    const visible = await page.getByText(needle, { exact: false }).first().isVisible().catch(() => false);
    if (visible) return { ok: true, scrolls };
    await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>("*"));
      const box = nodes.find(
        (el) => el.scrollHeight > el.clientHeight + 24 && getComputedStyle(el).overflowY !== "visible",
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
      const name = (node.getAttribute("aria-label") || node.textContent || "").replace(/\s+/g, " ").trim();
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

export async function paintMarks(page: Page): Promise<number> {
  return page.evaluate(() => {
    document.getElementById("__kitty_marks")?.remove();
    const layer = document.createElement("div");
    layer.id = "__kitty_marks";
    layer.setAttribute("aria-hidden", "true");
    layer.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483646;";
    const nodes = Array.from(
      document.querySelectorAll("a, button, input, textarea, select, [role='button'], [role='link']"),
    ).filter((el) => {
      if (!(el instanceof HTMLElement)) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 && rect.bottom > 0 && rect.top < innerHeight;
    });
    nodes.slice(0, 40).forEach((el, index) => {
      const rect = el.getBoundingClientRect();
      const badge = document.createElement("div");
      badge.textContent = String(index + 1);
      badge.style.cssText = `position:absolute;left:${rect.left}px;top:${rect.top}px;min-width:16px;height:16px;padding:0 3px;border-radius:8px;background:#b4a7f5;color:#14111f;font:700 10px sans-serif;line-height:16px;text-align:center;`;
      layer.appendChild(badge);
    });
    document.documentElement.appendChild(layer);
    return Math.min(40, nodes.length);
  });
}

export async function setZoom(page: Page, percent: number): Promise<number> {
  const scale = Math.min(200, Math.max(50, percent)) / 100;
  await page.evaluate((value) => {
    document.documentElement.style.zoom = String(value);
  }, scale);
  return scale;
}

export async function readClipboard(page: Page): Promise<string> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  return page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return "";
    }
  });
}

export async function writeClipboard(page: Page, text: string): Promise<boolean> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  return page.evaluate(async (value) => {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }, text);
}
