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

describe("browser reconnect and fail-loud behavior", () => {
  test.skipIf(!launched)(
    "reconnects after a disconnected page and retries navigate successfully",
    async () => {
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage();
        const session = new BrowserSession();
        await session.attachPageForTests(page);
        expect(session.isConnected()).toBe(true);

        await page.close();
        expect(session.isConnected()).toBe(false);

        const first = await session.computer({
          action: "navigate",
          url: "https://example.com/",
        });
        expect(String((first as { error?: string }).error ?? "")).toMatch(
          /browser page not connected/i,
        );

        const replacement = await browser.newPage();
        await session.attachPageForTests(replacement);
        expect(session.isConnected()).toBe(true);

        const server = createServer((_req, res) => {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end("<html><head><title>Recovered</title></head><body><h1>ok</h1></body></html>");
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        const address = server.address();
        const port = typeof address === "object" && address ? address.port : 0;
        const url = `http://127.0.0.1:${port}/`;
        try {
          const second = (await session.computer({ action: "navigate", url })) as {
            ok?: boolean;
            verified?: boolean;
            title?: string;
            url?: string;
            image?: unknown;
          };
          expect(second.ok).toBe(true);
          expect(second.verified).toBe(true);
          expect(second.title).toBe("Recovered");
          expect(second.url).toContain(`127.0.0.1:${port}`);
          expect(second.image).toBeTruthy();
        } finally {
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      } finally {
        await browser.close();
      }
    },
  );

  test.skipIf(!launched)(
    "fails loudly when the browser stays unavailable and never pretends success",
    async () => {
      const session = new BrowserSession();
      expect(session.isConnected()).toBe(false);
      const result = (await session.computer({
        action: "navigate",
        url: "https://example.com/",
      })) as { error?: string; ok?: boolean };
      expect(result.ok).toBeUndefined();
      expect(result.error).toMatch(/browser page not connected/i);
    },
  );
});
