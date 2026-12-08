/**
 * scrollUntil only reports a needle once its own text is on screen.
 * Run: bun test src/scroll-until.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Browser, chromium, type Page } from "playwright";
import { scrollUntil } from "./harness-session.ts";

async function launchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const ready = await launchable();

describe.skipIf(!ready)("scrollUntil", () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  async function withPage(html: string, run: (page: Page) => Promise<void>): Promise<void> {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    try {
      await page.setContent(`<!doctype html><style>body{margin:8px;font:16px/1.4 sans-serif}</style>${html}`);
      await run(page);
    } finally {
      await page.close();
    }
  }

  /** True when the element's centre is inside the viewport and every clipping ancestor. */
  const onScreen = (page: Page, id: string) =>
    page.evaluate((target) => {
      const el = document.getElementById(target);
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const x = rect.left + Math.min(rect.width, 40) / 2;
      const y = rect.top + rect.height / 2;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return false;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.overflowX === "visible" && style.overflowY === "visible") continue;
        const box = node.getBoundingClientRect();
        if (x < box.left || x > box.right || y < box.top || y > box.bottom) return false;
      }
      return true;
    }, id);

  test("a row clipped by its scroll pane is scrolled into the pane, not reported at once", async () => {
    await withPage(
      `<div id="box" style="height:120px;overflow:auto"><div style="height:600px">spacer</div><p id="row">Hidden row</p></div>`,
      async (page) => {
        expect(await onScreen(page, "row")).toBe(false);
        const result = await scrollUntil(page, "Hidden row");
        expect(result.ok).toBe(true);
        expect(result.scrolls).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.getElementById("box")?.scrollTop ?? 0)).toBeGreaterThan(0);
        expect(await onScreen(page, "row")).toBe(true);
      },
    );
  }, 30_000);

  test("hidden, transparent, and screen-reader-only copies on screen do not count", async () => {
    await withPage(
      `<p style="visibility:hidden">FIND_ME</p>
       <p style="opacity:0">FIND_ME</p>
       <span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">FIND_ME</span>
       <script>FIND_ME = 1</script>
       <div style="height:2400px"></div>
       <p id="real">FIND_ME</p>`,
      async (page) => {
        const result = await scrollUntil(page, "FIND_ME");
        expect(result.ok).toBe(true);
        expect(result.scrolls).toBeGreaterThan(0);
        expect(await onScreen(page, "real")).toBe(true);
      },
    );
  }, 30_000);

  test("a needle at the end of a tall paragraph needs a scroll even though the paragraph top shows", async () => {
    await withPage(
      `<style>html{scroll-behavior:smooth}</style>
       <p style="width:320px">${"filler words go here ".repeat(900)}END_NEEDLE</p>`,
      async (page) => {
        const textOnScreen = () =>
          page.evaluate(() => {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const at = (node as Text).data.indexOf("END_NEEDLE");
              if (at < 0) continue;
              const range = document.createRange();
              range.setStart(node, at);
              range.setEnd(node, at + "END_NEEDLE".length);
              const rect = range.getBoundingClientRect();
              return rect.height > 0 && rect.top >= 0 && rect.bottom <= innerHeight;
            }
            return false;
          });
        expect(await textOnScreen()).toBe(false);
        const result = await scrollUntil(page, "END_NEEDLE");
        expect(result.ok).toBe(true);
        expect(result.scrolls).toBeGreaterThan(0);
        expect(await page.evaluate(() => scrollY)).toBeGreaterThan(1000);
        expect(await textOnScreen()).toBe(true);
      },
    );
  }, 30_000);

  test("matching ignores case and extra whitespace, like wait_for", async () => {
    await withPage(
      `<div style="height:2000px"></div><p id="more">Load more
         comments</p>`,
      async (page) => {
        const result = await scrollUntil(page, "load MORE  comments");
        expect(result.ok).toBe(true);
        expect(await onScreen(page, "more")).toBe(true);
      },
    );
  }, 30_000);

  test("a slide clipped by overflow:hidden is not reported or force-scrolled", async () => {
    await withPage(
      `<div id="track" style="width:200px;overflow:hidden;white-space:nowrap">
         <span style="display:inline-block;width:200px">Slide one</span><span style="display:inline-block;width:200px">SLIDE_TWO</span>
       </div>`,
      async (page) => {
        const result = await scrollUntil(page, "SLIDE_TWO");
        expect(result.ok).toBe(false);
        expect(await page.evaluate(() => document.getElementById("track")?.scrollLeft ?? -1)).toBe(0);
      },
    );
  }, 30_000);

  test("lazy rows that are not in the DOM yet are still reached by blind scrolling", async () => {
    await withPage(
      `<div id="feed"></div>
       <script>
         const feed = document.getElementById("feed");
         let batch = 0;
         const more = () => {
           batch += 1;
           for (let i = 0; i < 30; i += 1) {
             const row = document.createElement("div");
             row.style.height = "40px";
             row.textContent = batch === 4 && i === 5 ? "LAZY_NEEDLE" : "row " + batch + "-" + i;
             if (row.textContent === "LAZY_NEEDLE") row.id = "lazy";
             feed.appendChild(row);
           }
         };
         more();
         addEventListener("scroll", () => {
           if (innerHeight + scrollY > document.body.scrollHeight - 200 && batch < 6) more();
         });
       </script>`,
      async (page) => {
        const result = await scrollUntil(page, "LAZY_NEEDLE");
        expect(result.ok).toBe(true);
        expect(await onScreen(page, "lazy")).toBe(true);
      },
    );
  }, 30_000);
});
