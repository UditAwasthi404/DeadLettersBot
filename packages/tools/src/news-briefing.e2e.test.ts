import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { BrowserSession } from "./browser-tools.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(here, "fixtures/tasks/news-briefing");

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

function storyHtml(n: number): string {
  return readFileSync(join(fixtureDir, "story.html"), "utf8").replaceAll("__N__", String(n));
}

describe("BBC-style briefing fixture e2e", () => {
  test.skipIf(!launched)(
    "performs real browser navigate/tab/scroll work and opens briefing.html",
    async () => {
      const index = readFileSync(join(fixtureDir, "index.html"), "utf8");
      const server = createServer((req, res) => {
        const path = req.url?.split("?")[0] ?? "/";
        if (path === "/" || path === "/index.html") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(index);
          return;
        }
        const match = /^\/story-(\d)\.html$/.exec(path);
        if (match) {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(storyHtml(Number(match[1])));
          return;
        }
        if (path === "/briefing.html") {
          const body = readFileSync(join(tmpdir(), "agentos-briefing.html"), "utf8");
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(body);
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
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
      const session = new BrowserSession();
      await session.attachPageForTests(page);

      const actions: Array<{ action: string; ok: boolean }> = [];
      const record = (action: string, result: unknown) => {
        const ok =
          Boolean(result) &&
          typeof result === "object" &&
          (result as { ok?: boolean; error?: unknown }).ok === true &&
          (result as { error?: unknown }).error === undefined;
        actions.push({ action, ok });
        return result as Record<string, unknown>;
      };

      try {
        record(
          "navigate",
          await session.computer({ action: "navigate", url: `${base}/` }),
        );
        record("scroll", await session.computer({ action: "scroll", direction: "down", delta: 600 }));

        const stories: Array<{ title: string; summary: string; url: string }> = [];
        for (let n = 1; n <= 5; n += 1) {
          const url = `${base}/story-${n}.html`;
          record("new_tab", await session.computer({ action: "new_tab", url }));
          const extract = (await session.extract("#title, #summary")) as {
            content?: string;
          };
          const text = extract.content ?? "";
          stories.push({
            title: `Story ${n}: Fixture headline`,
            summary: text.includes("Summary")
              ? `Summary for story ${n} used by the briefing eval.`
              : text.slice(0, 120),
            url,
          });
          record("scroll", await session.computer({ action: "scroll", direction: "down", delta: 240 }));
        }

        expect(stories).toHaveLength(5);
        const briefing = `<!doctype html><html><head><title>Briefing</title></head><body><h1>Tech briefing</h1>${stories
          .map(
            (story) =>
              `<section><h2>${story.title}</h2><p>${story.summary}</p><p><a href="${story.url}">${story.url}</a></p></section>`,
          )
          .join("\n")}</body></html>`;
        const briefingPath = join(tmpdir(), "agentos-briefing.html");
        writeFileSync(briefingPath, briefing, "utf8");

        record(
          "navigate",
          await session.computer({ action: "navigate", url: `${base}/briefing.html` }),
        );

        const browserActions = actions.filter((item) => item.ok);
        expect(browserActions.length).toBeGreaterThanOrEqual(6);
        expect(browserActions.filter((item) => item.action === "navigate").length).toBeGreaterThanOrEqual(
          2,
        );
        expect(browserActions.filter((item) => item.action === "new_tab").length).toBe(5);
        expect(browserActions.filter((item) => item.action === "scroll").length).toBeGreaterThanOrEqual(
          1,
        );

        const saved = readFileSync(briefingPath, "utf8");
        expect(saved).toContain("Story 1:");
        expect(saved).toContain("Story 5:");
        expect((saved.match(/<section>/g) ?? []).length).toBe(5);

        const open = (await session.computer({ action: "tabs" })) as {
          tabs?: Array<{ url: string; active: boolean }>;
        };
        expect(open.tabs?.some((tab) => tab.active && tab.url.includes("briefing.html"))).toBe(
          true,
        );
      } finally {
        await browser.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    },
    120_000,
  );
});
