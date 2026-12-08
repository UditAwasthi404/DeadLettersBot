/** Wave 2: deferred dialogs, main-frame auth, ref hover, scrollUntil scroller. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";
import { zoomClip } from "./computer-recovery.ts";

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

function page(title: string, body: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
}

describe.skipIf(!ready)("wave2 harness", () => {
  let base = "";
  let closeServer: (() => Promise<void>) | null = null;
  let session: BrowserSession;

  // Playwright navigate + settle + snapshot exceeds bun's 5s default.
  const timeout = 60_000;

  beforeAll(async () => {
    const routes: Record<string, string> = {
      "/": page("Home", `<a href="/article">Story</a>`),
      "/hover": page(
        "Hover",
        `<style>.menu{display:none} .wrap:hover .menu{display:block}</style>
         <div class="wrap"><button id="acct">Account</button><div class="menu"><a href="/ok">Profile</a></div></div>
         <p id="ok">idle</p>`,
      ),
      "/confirm": page(
        "Confirm",
        `<button id="go">Go</button><p id="out">idle</p>
         <script>go.onclick=()=>{out.textContent=confirm("Sure?")?"yes":"no"}</script>`,
      ),
      "/scroll": page(
        "Scroll",
        `<div id="side" style="height:120px;overflow:auto;width:80px;float:left">
           ${Array.from({ length: 40 }, (_, i) => `<div>side-${i}</div>`).join("")}
         </div>
         <div id="feed" style="height:200px;overflow:auto;margin-left:100px">
           ${Array.from({ length: 60 }, (_, i) => `<div>row-${i}</div>`).join("")}
           <div>TARGET_NEEDLE</div>
           ${Array.from({ length: 10 }, (_, i) => `<div>tail-${i}</div>`).join("")}
         </div>`,
      ),
      "/popup": page("Popup", `<a href="/article" target="_blank">Open story</a>`),
      "/article": page("Article", `<h1>Article</h1>`),
      "/deep": page(
        "Deep",
        `<style>html,body{margin:0}</style>
         <div style="height:2400px"></div>
         <button id="deep" style="width:220px;height:48px">Deep click</button>
         <p id="out">idle</p>
         <script>
           document.getElementById("deep").onclick = () => {
             document.getElementById("out").textContent = "hit";
           };
         </script>
         <div style="height:2400px"></div>`,
      ),
      "/stuck-window": page(
        "Stuck window",
        `<style>html,body{margin:0}</style>
         <div id="pane" style="height:560px;overflow:auto">
           ${Array.from({ length: 80 }, (_, i) => `<div style="height:48px">pane-${i}</div>`).join("")}
         </div>
         <div style="height:2600px"></div>
         <p id="needle">WINDOW_NEEDLE</p>
         <script>
           const pane = document.getElementById("pane");
           pane.scrollTop = pane.scrollHeight;
         </script>`,
      ),
      "/stuck-next": page(
        "Stuck next",
        `<style>html,body{margin:0;overflow:hidden;height:800px}</style>
         <div id="stuck" style="height:600px;overflow:auto">
           ${Array.from({ length: 40 }, (_, i) => `<div style="height:48px">stuck-${i}</div>`).join("")}
         </div>
         <div id="feed" style="height:150px;overflow:auto">
           <div>Feed head</div>
           <div style="height:900px"></div>
           <div id="needle">FEED_NEEDLE</div>
         </div>
         <script>
           const stuck = document.getElementById("stuck");
           stuck.scrollTop = stuck.scrollHeight;
         </script>`,
      ),
      "/sub401": page("Sub", `<p>ok</p><img src="/img-401" width="1" height="1" alt="x"/>`),
    };
    const server = createServer((req, res) => {
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (path === "/img-401") {
        res.writeHead(401, { "Content-Type": "text/plain" });
        res.end("nope");
        return;
      }
      if (path === "/secret") {
        res.writeHead(401, {
          "Content-Type": "text/plain",
          "WWW-Authenticate": 'Basic realm="x"',
        });
        res.end("auth");
        return;
      }
      const html = routes[path];
      if (!html) {
        res.writeHead(404);
        res.end("missing");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(html);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}`;
    closeServer = () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    session = new BrowserSession({ maxSteps: 200 });
    await session.launchLocal();
  });

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await closeServer?.();
  });

  test("zoomClip centers a region inside the viewport", () => {
    const clip = zoomClip(400, 300, 200, { width: 800, height: 600 });
    expect(clip.width).toBe(200);
    expect(clip.height).toBe(200);
    expect(clip.x).toBe(300);
    expect(clip.y).toBe(200);
  });

  test(
    "scroll_until scrolls the feed scroller and returns a snapshot",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/scroll` });
      const result = (await session.computer({
        action: "scroll_until",
        text: "TARGET_NEEDLE",
      })) as { ok?: boolean; outline?: string; scrolls?: number };
      expect(result.ok).toBe(true);
      // AX page-1 may still be the side list; prove the feed scroller moved.
      const feedTop = Number(
        ((await session.evaluate("document.getElementById('feed')?.scrollTop ?? -1")) as {
          result?: number;
        }).result ?? -1,
      );
      expect(feedTop).toBeGreaterThan(0);
    },
    timeout,
  );

  test(
    "subresource 401 does not set askUser",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/sub401` });
      await new Promise((r) => setTimeout(r, 300));
      const result = (await session.computer({ action: "snapshot" })) as { askUser?: boolean };
      expect(result.askUser).toBeFalsy();
    },
    timeout,
  );

  test(
    "main-frame document 401 sets askUser on next action",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/secret` });
      const result = (await session.computer({ action: "click", query: "missing" })) as {
        askUser?: boolean;
      };
      expect(result.askUser).toBe(true);
    },
    timeout,
  );

  test(
    "confirm dialog is deferred and resolved by dialog action",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/confirm` });
      const clicked = (await session.computer({ action: "click", query: "Go" })) as {
        pendingDialog?: { type: string };
        lastDialog?: { type: string };
        hint?: string;
      };
      expect(clicked.pendingDialog?.type ?? clicked.lastDialog?.type).toBe("confirm");
      expect(String(clicked.hint ?? "")).toMatch(/dialog/i);
      const resolved = (await session.computer({ action: "dialog", accept: true })) as {
        resolved?: boolean;
        ok?: boolean;
      };
      expect(resolved.ok).toBe(true);
      expect(resolved.resolved).toBe(true);
    },
    timeout,
  );

  test(
    "popup does not steal the current tab",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/popup` });
      const before = (await session.computer({ action: "tabs" })) as {
        currentTabId?: string;
        tabs?: unknown[];
      };
      expect(before.currentTabId).toBeTruthy();
      const clicked = (await session.computer({ action: "click", query: "Open story" })) as {
        popupTabId?: string;
      };
      await new Promise((r) => setTimeout(r, 400));
      const after = (await session.computer({ action: "tabs" })) as {
        currentTabId?: string;
        tabs?: unknown[];
      };
      expect((after.tabs ?? []).length).toBeGreaterThanOrEqual(2);
      expect(String(after.currentTabId ?? "")).toBe(String(before.currentTabId ?? ""));
      expect(Boolean(clicked.popupTabId) || (after.tabs ?? []).length >= 2).toBe(true);
    },
    timeout,
  );

  test(
    "hover with @eN does not hard-error",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/hover` });
      const snap = (await session.computer({ action: "snapshot" })) as {
        outline?: string;
        snapshotId?: string;
      };
      const match = (snap.outline ?? "").match(/@(e\d+)[^\n]*Account/i);
      const id = match?.[1];
      expect(id).toBeTruthy();
      if (!id) throw new Error("missing Account ref");
      const ref = snap.snapshotId ? `@${snap.snapshotId}:${id}` : `@${id}`;
      const result = (await session.computer({ action: "hover", ref })) as {
        ok?: boolean;
        error?: string;
        css?: { x: number; y: number };
        action?: string;
      };
      expect(String(result.error ?? "")).not.toMatch(/no accessibility ref/i);
      expect(result.action === "hover" || result.css || result.ok !== false).toBe(true);
    },
    timeout,
  );

  test(
    "actOnRef clicks a scrolled target in viewport coordinates",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/deep` });
      const result = (await session.computer({ action: "click", query: "Deep click" })) as {
        ok?: boolean;
        error?: string;
        css?: { x: number; y: number };
      };
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      const probe = (await session.evaluate(`(() => {
        const button = document.getElementById("deep");
        const rect = button.getBoundingClientRect();
        return {
          out: document.getElementById("out").textContent,
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
          scrollY: window.scrollY,
        };
      })()`)) as {
        result?: { out: string; x: number; y: number; scrollY: number };
        error?: string;
      };
      expect(probe.error).toBeUndefined();
      expect(probe.result?.out).toBe("hit");
      expect(probe.result?.scrollY ?? 0).toBeGreaterThan(1500);
      expect(result.css?.y ?? 9999).toBeLessThan(800);
      expect(Math.abs((result.css?.x ?? 0) - (probe.result?.x ?? 0))).toBeLessThan(8);
      expect(Math.abs((result.css?.y ?? 0) - (probe.result?.y ?? 0))).toBeLessThan(8);
    },
    timeout,
  );

  test(
    "scroll_until leaves a maxed nested pane and scrolls the window",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/stuck-window` });
      const result = (await session.computer({
        action: "scroll_until",
        text: "WINDOW_NEEDLE",
      })) as { ok?: boolean; scrolls?: number; error?: string };
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(result.scrolls ?? 99).toBeLessThan(12);
      const state = (await session.evaluate(`(() => {
        const pane = document.getElementById("pane");
        const scrolling = document.scrollingElement;
        return {
          pane: pane.scrollTop,
          paneMax: pane.scrollHeight - pane.clientHeight,
          win: scrolling ? scrolling.scrollTop : window.scrollY,
        };
      })()`)) as { result?: { pane: number; paneMax: number; win: number } };
      expect(state.result?.win ?? 0).toBeGreaterThan(600);
      expect((state.result?.pane ?? 0) + 2).toBeGreaterThan(state.result?.paneMax ?? 0);
    },
    timeout,
  );

  test(
    "scroll_until leaves a maxed pane and scrolls the next scroller",
    async () => {
      await session.computer({ action: "navigate", url: `${base}/stuck-next` });
      const result = (await session.computer({
        action: "scroll_until",
        text: "FEED_NEEDLE",
      })) as { ok?: boolean; scrolls?: number; error?: string };
      expect(result.error).toBeUndefined();
      expect(result.ok).toBe(true);
      expect(result.scrolls ?? 99).toBeLessThan(8);
      const state = (await session.evaluate(`(() => {
        const stuck = document.getElementById("stuck");
        const feed = document.getElementById("feed");
        return {
          stuck: stuck.scrollTop,
          stuckMax: stuck.scrollHeight - stuck.clientHeight,
          feed: feed.scrollTop,
        };
      })()`)) as { result?: { stuck: number; stuckMax: number; feed: number } };
      expect(state.result?.feed ?? 0).toBeGreaterThan(400);
      expect((state.result?.stuck ?? 0) + 2).toBeGreaterThan(state.result?.stuckMax ?? 0);
    },
    timeout,
  );
});
