/** actOnRef/refBoxes in real Chromium: shadow DOM, wrapped links, overlays, iframes, consent. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type Browser, type Page, chromium } from "playwright";
import { actOnRef, dismissConsent, refBoxes, snapshotPage } from "./a11y-browser.ts";
import { findConsentRef } from "./a11y-snapshot.ts";
import { BrowserSession } from "./browser-tools.ts";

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

const ARTICLE = Array.from(
  { length: 30 },
  (_, index) => `<p>Paragraph ${index + 1} of the long story about the regional council budget.</p>`,
).join("");

function framePage(host: string, port: number, cover: boolean): string {
  return `<!doctype html><title>Frame</title><body style="margin:0">
    <div style="height:300px">top</div>
    <iframe id="f" src="http://${host}:${port}/inner"
      style="display:block;width:400px;height:200px;border:20px solid #333;padding:10px"></iframe>
    ${cover ? '<div style="position:fixed;left:0;top:250px;width:800px;height:300px;z-index:5;background:rgba(0,0,0,.3)">Promo</div>' : ""}
    <script>addEventListener("message", (event) => { document.title = String(event.data); });</script>
  </body>`;
}

const ROUTES: Record<string, string> = {
  "/inner": `<!doctype html><body style="margin:0">
    <button id="b" style="width:60px;height:24px" onclick="parent.postMessage('hit', '*')">Inner</button>
  </body>`,
  "/shadow": `<!doctype html><title>Shadow</title><body>
    <x-card></x-card><p id="out">idle</p>
    <script>
      customElements.define("x-card", class extends HTMLElement {
        constructor() {
          super();
          const root = this.attachShadow({ mode: "open" });
          root.innerHTML = '<div><button id="sb" style="width:120px;height:30px">Shadow go</button></div>';
          root.getElementById("sb").onclick = () => { document.getElementById("out").textContent = "hit"; };
        }
      });
    </script></body>`,
  // Two fragments: the link's bounding-box center lands on the fillers, not the link.
  "/wrap": `<!doctype html><title>Wrap</title><body style="margin:0">
    <div style="width:240px;font-size:0">
      <span style="display:inline-block;width:160px;height:20px;background:#ddd"></span><a
        href="#landed" id="l" aria-label="Wrapped story" style="font:16px/20px sans-serif"><span
        style="display:inline-block;width:60px;height:20px;background:#9cf"></span><span
        style="display:inline-block;width:60px;height:20px;background:#9cf"></span></a><span
        style="display:inline-block;width:180px;height:20px;background:#ddd"></span>
    </div>
    <script>document.getElementById("l").onclick = (event) => { event.preventDefault(); document.title = "hit"; };</script>
  </body>`,
  // font-size:0 strips inline-block gaps; the link's own box then has no height.
  "/icon": `<!doctype html><title>Icon</title><body>
    <div style="font-size:0"><a href="#" id="icon" aria-label="Open profile"><span
      style="display:inline-block;width:40px;height:40px;background:#9cf"></span></a></div>
    <script>document.getElementById("icon").onclick = (event) => { event.preventDefault(); document.title = "hit"; };</script>
  </body>`,
  "/overlay": `<!doctype html><title>Overlay</title><body>
    <button id="b" onclick="document.title='hit'">Buy now</button>
    <div style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:9">Sale ends soon</div>
  </body>`,
  "/long": `<!doctype html><title>Long</title><body style="margin:0">
    ${Array.from({ length: 30 }, (_, index) => `<div style="height:100px"><button>Row ${index + 1}</button></div>`).join("")}
  </body>`,
  "/cookie": `<!doctype html><title>News</title><body>
    <main><h1>Council budget</h1>
      <button onclick="window.__accepted = 1">Accept</button>
      ${ARTICLE}
    </main>
    <div style="position:fixed;left:0;right:0;bottom:0;background:#fff;padding:12px;z-index:9">
      <p>We use cookies to improve your experience.</p>
      <button onclick="this.parentNode.remove(); document.title = 'cookies-ok'">Accept</button>
    </div>
  </body>`,
  "/invite": `<!doctype html><title>Team</title><body>
    <div role="dialog" aria-label="Invitation">
      <p>Priya invited you to join the Design team.</p>
      <button onclick="window.__accepted = 1">Accept</button>
      <button>Decline</button>
    </div>
  </body>`,
};

describe.skipIf(!ready)("actOnRef and refBoxes in Chromium", () => {
  let browser: Browser;
  let server: Server;
  let port = 0;

  beforeAll(async () => {
    server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const host = url.searchParams.get("host") ?? "127.0.0.1";
      const html =
        url.pathname === "/frame" || url.pathname === "/frame-covered"
          ? framePage(host, port, url.pathname === "/frame-covered")
          : ROUTES[url.pathname];
      if (!html) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
    server?.close();
  });

  async function open(path: string): Promise<Page> {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    await page.goto(`http://127.0.0.1:${port}${path}`);
    return page;
  }

  async function refNamed(page: Page, name: string) {
    const snap = await snapshotPage(page);
    const ref = snap.refs.find((item) => item.name === name);
    if (!ref) throw new Error(`no ref "${name}" in ${snap.outline}`);
    return { snap, ref };
  }

  test(
    "clicks a button inside open shadow DOM",
    async () => {
      const page = await open("/shadow");
      try {
        const { ref } = await refNamed(page, "Shadow go");
        await actOnRef(page, ref, "click");
        expect(await page.textContent("#out")).toBe("hit");
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "clicks a wrapped link on a fragment when its box center misses",
    async () => {
      const page = await open("/wrap");
      try {
        const centerMisses = await page.evaluate(() => {
          const link = document.getElementById("l");
          if (!link) return false;
          const box = link.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return link.getClientRects().length === 2 && !link.contains(hit);
        });
        expect(centerMisses).toBe(true);
        const { ref } = await refNamed(page, "Wrapped story");
        await actOnRef(page, ref, "click");
        expect(await page.title()).toBe("hit");
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "boxes and clicks an icon link whose own box is empty under font-size:0",
    async () => {
      const page = await open("/icon");
      try {
        const empty = await page.evaluate(
          () => (document.getElementById("icon")?.getBoundingClientRect().height ?? 99) < 2,
        );
        expect(empty).toBe(true);
        const { ref } = await refNamed(page, "Open profile");
        const [box] = await refBoxes(page, [ref]);
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(38);
        await actOnRef(page, ref, "click");
        expect(await page.title()).toBe("hit");
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "reports OCCLUDED instead of clicking through a real overlay",
    async () => {
      const page = await open("/overlay");
      try {
        const { ref } = await refNamed(page, "Buy now");
        await expect(actOnRef(page, ref, "click")).rejects.toThrow(/OCCLUDED/);
        expect(await page.title()).toBe("Overlay");
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  for (const host of ["127.0.0.1", "localhost"]) {
    test(
      `reads, boxes, and clicks a control inside an in-process iframe (${host})`,
      async () => {
        const page = await open(`/frame?host=${host}`);
        try {
          await page.waitForFunction(() => {
            const frame = document.getElementById("f") as HTMLIFrameElement | null;
            return Boolean(frame?.contentWindow) && document.readyState === "complete";
          });
          const { ref } = await refNamed(page, "Inner");
          expect(ref.frameIndex).toBeGreaterThan(0);
          // 300px spacer, then a 20px border and 10px padding around the frame content.
          const [box] = await refBoxes(page, [ref]);
          expect(Math.abs((box?.x ?? -99) - 30)).toBeLessThanOrEqual(1);
          expect(Math.abs((box?.y ?? -99) - 330)).toBeLessThanOrEqual(1);
          await actOnRef(page, ref, "click");
          await page.waitForFunction(() => document.title === "hit", undefined, { timeout: 3_000 });
        } finally {
          await page.close();
        }
      },
      60_000,
    );
  }

  test(
    "reports OCCLUDED when the parent page covers an iframe control",
    async () => {
      const page = await open("/frame-covered");
      try {
        await page.waitForLoadState("load");
        const { ref } = await refNamed(page, "Inner");
        await expect(actOnRef(page, ref, "click")).rejects.toThrow(/OCCLUDED/);
        await page.waitForTimeout(200);
        expect(await page.title()).toBe("Frame");
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "multi-ref boxes keep only on-screen refs; a single ref still gets its box",
    async () => {
      const page = await open("/long");
      try {
        const snap = await snapshotPage(page);
        expect(snap.refs.length).toBe(30);
        const boxes = await refBoxes(page, snap.refs);
        expect(boxes.length).toBeGreaterThan(3);
        expect(boxes.length).toBeLessThan(10);
        for (const box of boxes) {
          expect(box.y + box.height).toBeGreaterThan(0);
          expect(box.y).toBeLessThan(600);
        }
        const last = snap.refs.find((ref) => ref.name === "Row 30");
        if (!last) throw new Error("no Row 30");
        const [far] = await refBoxes(page, [last]);
        expect(far?.y ?? 0).toBeGreaterThan(600);
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "dismissConsent clicks the cookie banner's Accept, not the article's",
    async () => {
      const page = await open("/cookie");
      try {
        const snap = await snapshotPage(page);
        const consent = findConsentRef(snap.refs);
        if (!consent) throw new Error(`no consent ref in ${snap.outline}`);
        expect(await dismissConsent(page, consent)).toBe("pointer");
        expect(await page.title()).toBe("cookies-ok");
        expect(await page.evaluate(() => (window as { __accepted?: number }).__accepted)).toBeUndefined();
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  test(
    "snapshot auto-dismisses a cookie banner but never accepts an invitation",
    async () => {
      for (const [path, dismissed] of [
        ["/cookie", true],
        ["/invite", false],
      ] as const) {
        const page = await open(path);
        const session = new BrowserSession({ maxSteps: 30 });
        try {
          await session.attachPageForTests(page);
          const result = (await session.computer({ action: "snapshot" })) as { hint?: string };
          expect(await page.evaluate(() => (window as { __accepted?: number }).__accepted)).toBeUndefined();
          if (dismissed) expect(await page.title()).toBe("cookies-ok");
          else expect(result.hint ?? "").not.toMatch(/consent/i);
        } finally {
          await page.close();
        }
      }
    },
    90_000,
  );
});
