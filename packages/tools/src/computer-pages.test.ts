import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { emptyRuntime, runComputerAction } from "./browser-actions.ts";

const here = dirname(fileURLToPath(import.meta.url));

async function withPage(file: string, run: (url: string) => Promise<void>): Promise<void> {
  const html = readFileSync(join(here, "fixtures/tasks", file), "utf8");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  try {
    await run(`http://127.0.0.1:${port}/`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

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

describe("computer actions on local pages", () => {
  test.skipIf(!launched)(
    "dismisses a cookie banner, fills the form, and checks the result",
    async () => {
      await withPage("contact.html", async (url) => {
        const browser = await chromium.launch({ headless: true });
        try {
          const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
          await page.goto(url);
          let runtime = emptyRuntime();
          for (const request of [
            { action: "type" as const, query: "Name", text: "Ada" },
            { action: "type" as const, query: "Email", text: "ada@example.com" },
            { action: "type" as const, query: "Message", text: "hello" },
            {
              action: "click" as const,
              query: "Send message",
              expect: "Thanks, we got your message",
            },
          ]) {
            const outcome = await runComputerAction(page, request, runtime);
            runtime = outcome.runtime;
            expect(outcome.result.ok).toBe(true);
          }
          expect(await page.locator("#out").innerText()).toBe("Thanks, we got your message");
          expect(runtime.memory.evidence.join(" ")).toMatch(/Thanks/);
        } finally {
          await browser.close();
        }
      });
    },
  );

  test.skipIf(!launched)("waits for a control that appears after the first look", async () => {
    await withPage("delayed.html", async (url) => {
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
        await page.goto(url);
        const outcome = await runComputerAction(
          page,
          { action: "click", query: "Refresh", expect: "Updated" },
          emptyRuntime(),
        );
        expect(outcome.result.verified).toBe(true);
        expect(await page.locator("#out").innerText()).toBe("Updated");
      } finally {
        await browser.close();
      }
    });
  });
});
