/** Tree-path stuck recovery runs scroll and Tab instead of only returning nextAction. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "C:\\Users\\Udit\\AppData\\Local\\ms-playwright";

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

const PAGE = `<!doctype html><html><head><title>Stuck</title></head><body>
<button id="stay" type="button" autofocus>Stay</button>
<input id="next" aria-label="Next field" />
<script>
  document.body.dataset.wheels = "0";
  document.body.dataset.tabs = "0";
  window.addEventListener("wheel", () => {
    document.body.dataset.wheels = String(Number(document.body.dataset.wheels) + 1);
  }, true);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      document.body.dataset.tabs = String(Number(document.body.dataset.tabs) + 1);
    }
  }, true);
</script>
</body></html>`;

describe.skipIf(!ready)("tree stuck recovery", () => {
  let browser: Browser | null = null;
  let page: Page | null = null;
  let session: BrowserSession | null = null;
  let closeServer: (() => Promise<void>) | null = null;
  const timeout = 90_000;

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await browser?.close().catch(() => {});
    await closeServer?.();
  });

  test(
    "repeated no-op clicks auto-scroll then press Tab",
    async () => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(PAGE);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as AddressInfo;
      closeServer = () =>
        new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

      browser = await chromium.launch({ headless: true });
      page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      session = new BrowserSession({ maxSteps: 40 });
      await session.attachPageForTests(page);
      await session.computer({ action: "navigate", url: `http://127.0.0.1:${addr.port}/` });

      const taken: string[] = [];
      for (let i = 0; i < 6 && (taken.length < 2); i += 1) {
        const result = (await session.computer({ action: "click", query: "Stay" })) as {
          recoveryTaken?: string;
          error?: string;
        };
        expect(String(result.error ?? "")).not.toMatch(/STALE_REF|OCCLUDED/);
        if (result.recoveryTaken) taken.push(result.recoveryTaken);
      }

      const counts = (await session.evaluate(
        "({ wheels: Number(document.body.dataset.wheels || 0), tabs: Number(document.body.dataset.tabs || 0) })",
      )) as { result?: { wheels?: number; tabs?: number } };
      expect(taken).toEqual(["scrolled", "pressed Tab"]);
      expect(counts.result?.wheels ?? 0).toBeGreaterThan(0);
      expect(counts.result?.tabs ?? 0).toBeGreaterThan(0);
    },
    timeout,
  );
});

const LOOP_PAGE = `<!doctype html><html><head><title>Loops</title></head><body>
<button id="stay" type="button">Stay</button>
<button id="other" type="button">Other</button>
<p id="msg">idle</p>
<button id="slow" type="button">Slow</button>
<button id="lazy" type="button">Load list</button>
<button id="never" type="button">Nothing</button>
<label for="name">Your name</label><input id="name" aria-label="Your name" />
<p id="echo"></p>
<script>
  window.clicks = { lazy: 0, never: 0 };
  let wiped = false;
  document.getElementById("name").addEventListener("input", (event) => {
    const field = event.target;
    if (!wiped) {
      wiped = true;
      setTimeout(() => { field.value = ""; }, 0);
      return;
    }
    echo.textContent = "Hello " + field.value;
  });
  slow.onclick = () => setTimeout(() => { msg.textContent = "Slow done"; }, 900);
  // The first click lands before the handler hydrates; only the second works.
  let hydrated = false;
  lazy.onclick = () => {
    window.clicks.lazy += 1;
    if (!hydrated) { hydrated = true; return; }
    msg.textContent = "List loaded";
  };
  never.onclick = () => { window.clicks.never += 1; };
</script>
</body></html>`;

interface StepResult {
  ok?: boolean;
  verified?: boolean;
  changed?: boolean;
  blockedSignature?: string;
  nextAction?: { action?: string; ref?: string };
  recoveryTaken?: string;
  expectation?: string;
  ref?: string;
}

describe.skipIf(!ready)("tree loop evasion and expect recovery", () => {
  let browser: Browser | null = null;
  let session: BrowserSession | null = null;
  let closeServer: (() => Promise<void>) | null = null;
  let base = "";
  const timeout = 90_000;

  beforeAll(async () => {
    const server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(LOOP_PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    base = `http://127.0.0.1:${addr.port}/`;
    closeServer = () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    session = new BrowserSession({ maxSteps: 80 });
    await session.attachPageForTests(page);
  });

  afterAll(async () => {
    await session?.disconnect().catch(() => {});
    await browser?.close().catch(() => {});
    await closeServer?.();
  });

  async function act(args: Record<string, unknown>): Promise<StepResult> {
    return (await session!.computer(args)) as StepResult;
  }

  test(
    "switching between query and ref cannot dodge the loop detector",
    async () => {
      await act({ action: "navigate", url: base });
      const first = await act({ action: "click", query: "Stay" });
      expect(first.ok).toBe(true);
      const second = await act({ action: "click", ref: first.ref });
      const third = await act({ action: "click", query: "Stay" });
      for (const repeat of [second, third]) {
        expect(repeat.ok).toBe(false);
        expect(repeat.verified).toBe(false);
        expect(repeat.blockedSignature).toBe(`click|${first.ref}||||||`);
        expect(repeat.nextAction?.action).toBeTruthy();
      }
    },
    timeout,
  );

  test(
    "a stuck click prefers the alternate control over scroll and Tab",
    async () => {
      await act({ action: "navigate", url: base });
      await act({ action: "click", query: "Stay" });
      const results: StepResult[] = [];
      for (let i = 0; i < 4; i += 1) results.push(await act({ action: "click", query: "Stay" }));
      for (const result of results) {
        expect(result.ok).toBe(false);
        expect(result.nextAction?.action).toBe("click");
        expect(result.nextAction?.ref).not.toBe(result.ref);
        expect(result.recoveryTaken).toBeUndefined();
      }
      // Nearest enabled control in tree order is the "Other" button.
      const other = (await session!.computer({ action: "find", query: "Other" })) as {
        matches?: Array<{ ref?: string }>;
      };
      expect(other.matches?.[0]?.ref).toBeTruthy();
      expect(results[0]?.nextAction?.ref ?? "").toBe(other.matches?.[0]?.ref ?? "-");
    },
    timeout,
  );

  test(
    "a missed expect waits for late content before reporting",
    async () => {
      await act({ action: "navigate", url: base });
      const result = await act({ action: "click", query: "Slow", expect: "Slow done" });
      expect(result.verified).toBe(true);
      expect(result.ok).toBe(true);
      expect(result.recoveryTaken).toBe("waited");
      expect(result.expectation).toBe('Saw "Slow done".');
    },
    timeout,
  );

  test(
    "a click that changed nothing is retried once when the expect misses",
    async () => {
      await act({ action: "navigate", url: base });
      // Already focused, so the swallowed first click leaves the tree identical.
      await act({ action: "focus", query: "Load list" });
      const result = await act({ action: "click", query: "Load list", expect: "List loaded" });
      expect(result.verified).toBe(true);
      expect(result.recoveryTaken).toBe("waited+retried");
      const clicks = (await session!.evaluate("window.clicks.lazy")) as { result?: number };
      expect(clicks.result).toBe(2);
    },
    timeout,
  );

  test(
    "typing is retried once when hydration wipes the first value",
    async () => {
      await act({ action: "navigate", url: base });
      const result = await act({
        action: "type",
        query: "Your name",
        text: "Ada",
        expect: "Hello Ada",
      });
      expect(result.verified).toBe(true);
      expect(result.recoveryTaken).toBe("waited+retried");
    },
    timeout,
  );

  test(
    "a click that changed the page is not clicked twice; a miss ends verified false",
    async () => {
      await act({ action: "navigate", url: base });
      const result = await act({ action: "click", query: "Nothing", expect: "Never shown" });
      expect(result.verified).toBe(false);
      expect(result.blockedSignature).toBeUndefined();
      expect(result.recoveryTaken).toBe("waited+scrolled");
      expect(result.expectation).toBe('Did not see "Never shown".');
      expect(result.nextAction).toEqual({ action: "snapshot" });
      const clicks = (await session!.evaluate("window.clicks.never")) as { result?: number };
      expect(clicks.result).toBe(1);
    },
    timeout,
  );
});
