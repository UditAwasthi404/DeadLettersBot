/**
 * Regression for the failed BBC → arXiv computer-use run:
 * navigate timeouts, stale outlines after navigate, and snapshot returning only "no change".
 */
import { describe, expect, test } from "bun:test";
import { createServer } from "node:http";
import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

async function chromiumLaunchable(): Promise<boolean> {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

const launched = await chromiumLaunchable();

function html(title: string, main: string): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>
<nav aria-label="Sections"><a href="/">Home</a><a href="/sport">Sport</a><a href="/weather">Weather</a></nav>
<main><h1>${main}</h1>
<article><h2>AI chip race heats up</h2><a href="/ai-1">OpenAI launches new model</a></article>
<article><h2>Robotics breakthrough</h2><a href="/ai-2">Warehouse robots learn faster</a></article>
<article><h2>EU AI Act update</h2><a href="/ai-3">Regulators finalize code</a></article>
</main></body></html>`;
}

function arxivHtml(): string {
  return `<!doctype html><html><head><title>cs.AI recent</title></head><body>
<nav><a href="/">arXiv</a></nav>
<main><h1>Computer Science > Artificial Intelligence</h1>
<div class="list">
<a href="/abs/1">Paper Title One: Scaling Laws</a>
<a href="/abs/2">Paper Title Two: Tool Use</a>
<a href="/abs/3">Paper Title Three: Agents</a>
</div></main></body></html>`;
}

describe("navigate + snapshot regressions (BBC→arXiv sequence)", () => {
  test.skipIf(!launched)(
    "A/B/C: slow navigate stays ok, never returns previous outline, explicit snapshot is never only no change",
    async () => {
      let newsHits = 0;
      const server = createServer((req, res) => {
        const path = req.url?.split("?")[0] ?? "/";
        if (path === "/news/technology") {
          newsHits += 1;
          // First hit: delay past the old 20s-style race by streaming slowly then completing.
          // We still finish well under the new commit+poll budget.
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.write("<!doctype html><html><head>");
          setTimeout(() => {
            res.write(`<title>Technology - BBC News</title></head><body>`);
            res.end(html("Technology - BBC News", "Technology").replace(/^[\s\S]*<body>/, ""));
          }, newsHits === 1 ? 800 : 20);
          return;
        }
        if (path === "/list/cs.AI/recent") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(arxivHtml());
          return;
        }
        res.writeHead(404);
        res.end("missing");
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const session = new BrowserSession();
      await session.attachPageForTests(page);
      try {
        const first = (await session.computer({
          action: "navigate",
          url: `${base}/news/technology`,
        })) as {
          ok?: boolean;
          outline?: string;
          title?: string;
          diff?: string;
        };
        expect(first.ok).toBe(true);
        expect(first.title).toMatch(/Technology/i);
        expect(first.outline ?? "").toContain("AI chip race heats up");
        expect(first.outline ?? "").not.toBe("no change");

        // Seed a previous outline, then navigate away — must not return the BBC outline.
        const snapBbc = (await session.computer({ action: "snapshot" })) as {
          outline?: string;
          diff?: string;
        };
        expect(snapBbc.outline ?? "").toContain("AI chip race heats up");
        expect(snapBbc.outline ?? "").not.toBe("no change");
        // Diff may be "no change" as a separate field, but outline must stay full.
        if (snapBbc.diff) expect(snapBbc.outline).not.toBe(snapBbc.diff === "no change" ? "no change" : "");

        const arxiv = (await session.computer({
          action: "navigate",
          url: `${base}/list/cs.AI/recent`,
        })) as { ok?: boolean; outline?: string; title?: string };
        expect(arxiv.ok).toBe(true);
        expect(arxiv.title).toMatch(/cs\.AI|Artificial Intelligence/i);
        expect(arxiv.outline ?? "").toContain("Paper Title One");
        expect(arxiv.outline ?? "").not.toContain("AI chip race heats up");
        expect(arxiv.outline ?? "").not.toBe("no change");

        const snapArxiv = (await session.computer({
          action: "snapshot",
          expect: "paper titles",
        })) as {
          outline?: string;
          diff?: string;
          verified?: boolean;
          matches?: unknown[];
          poor?: boolean;
        };
        expect(snapArxiv.outline ?? "").not.toBe("no change");
        expect(snapArxiv.outline ?? "").toContain("Paper Title");
        // expect "paper titles" is a phrase; titles exist even if the exact phrase does not
        const find = (await session.computer({
          action: "find",
          text: "Paper Title",
        })) as { matchCount?: number; outline?: string };
        expect(find.matchCount ?? 0).toBeGreaterThan(0);
        expect(find.outline ?? "").toContain("Paper Title One");

        const read = (await session.computer({
          action: "read",
          ref: "main",
        })) as { text?: string; poor?: boolean };
        expect(read.text ?? "").toContain("Paper Title One");
        expect(read.poor).not.toBe(true);

        const page2 = (await session.computer({ action: "snapshot", page: 1 })) as {
          outline?: string;
        };
        expect(page2.outline ?? "").not.toBe("no change");
      } finally {
        await session.disconnect().catch(() => {});
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );

  test.skipIf(!launched)(
    "settles empty tree then dismisses a delayed cookie wall before returning headlines",
    async () => {
      let hits = 0;
      const server = createServer((_req, res) => {
        hits += 1;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        // First paint is empty of controls; consent + articles appear after a short delay via JS.
        res.end(`<!doctype html><title>News</title><body>
<main id="root"></main>
<script>
setTimeout(() => {
  root.innerHTML = \`
  <div role="dialog" aria-label="Your privacy, your choice">
    <h1>Your privacy, your choice</h1>
    <button id="accept">Accept all cookies</button>
  </div>
  <article><h2>AI chip race heats up</h2><a href="/a">OpenAI launches new model</a></article>
  \`;
  document.getElementById('accept').onclick = () => {
    document.querySelector('[role=dialog]')?.remove();
  };
}, 700);
</script></body>`);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const session = new BrowserSession();
      await session.attachPageForTests(page);
      try {
        const nav = (await session.computer({
          action: "navigate",
          url: `http://127.0.0.1:${port}/`,
        })) as {
          ok?: boolean;
          poor?: boolean;
          modality?: string;
          outline?: string;
          refCount?: number;
        };
        expect(nav.ok).toBe(true);
        expect(nav.modality).toBe("text");
        expect(nav.poor).not.toBe(true);
        expect(nav.outline ?? "").toContain("AI chip race heats up");
        expect(nav.refCount ?? 0).toBeGreaterThan(0);
        expect(hits).toBeGreaterThan(0);
      } finally {
        await session.disconnect().catch(() => {});
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    30_000,
  );

  test.skipIf(!launched)(
    "D/E: paging, find, read, expect miss takes a screenshot and marks poor",
    async () => {
      const server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html("Technology - BBC News", "Technology"));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      const browser = await chromium.launch({ headless: true });
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const session = new BrowserSession();
      await session.attachPageForTests(page);
      try {
        const nav = (await session.computer({
          action: "navigate",
          url: `http://127.0.0.1:${port}/`,
        })) as { ok?: boolean };
        expect(nav.ok).toBe(true);

        const findAi = (await session.computer({
          action: "find",
          query: "AI",
          role: "link",
        })) as { matchCount?: number };
        expect(findAi.matchCount ?? 0).toBeGreaterThan(0);

        const miss = (await session.computer({
          action: "read",
          ref: "main",
          expect: "this-string-is-definitely-not-on-the-page-zz",
        })) as {
          modality?: string;
          poor?: boolean;
          verified?: boolean;
          image?: { data?: string };
        };
        expect(miss.verified).toBe(false);
        expect(miss.poor).toBe(true);
        expect(miss.modality).toBe("screenshot");
        expect(miss.image?.data?.length ?? 0).toBeGreaterThan(100);
      } finally {
        await session.disconnect().catch(() => {});
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
  );
});
