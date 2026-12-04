/**
 * Regression: Google Forms–style hydration marks every control disabled until JS unlocks them.
 * Also covers select_option / set_checked / set_date / set_time on ARIA widgets.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, chromium } from "playwright";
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
const fixtureHtml = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "fixtures/tasks/google-form-like.html"),
  "utf8",
);

async function withFixture(
  run: (session: BrowserSession, page: Page, base: string) => Promise<void>,
): Promise<void> {
  const server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(fixtureHtml);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const base = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const session = new BrowserSession();
  await session.attachPageForTests(page);
  try {
    await run(session, page, base);
  } finally {
    await session.disconnect().catch(() => {});
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("google-forms hydration + form actions", () => {
  test.skipIf(!launched)(
    "navigate waits out disabled hydration and does not outline hidden natives",
    async () => {
      await withFixture(async (session, _page, base) => {
        const nav = (await session.computer({ action: "navigate", url: `${base}/` })) as {
          outline?: string;
          ok?: boolean;
        };
        expect(nav.ok).toBe(true);
        const outline = String(nav.outline ?? "");
        const disabled = outline.split("\n").filter((line) => line.includes("[disabled]"));
        expect(disabled.length).toBe(0);
        expect(outline).toMatch(/@e\d+ textbox "Full name"/i);
        expect(outline).toMatch(/radio "TypeScript"/i);
        // Hidden forever-disabled sentinel must not appear as an interactive textbox.
        const textboxes = outline.split("\n").filter((line) => /@e\d+ textbox/.test(line));
        expect(textboxes.length).toBe(1);
      });
    },
  );

  test.skipIf(!launched)("fills ARIA widgets with form actions end to end", async () => {
    await withFixture(async (session, page, base) => {
      await session.computer({ action: "navigate", url: `${base}/` });
      await session.computer({ action: "type", query: "Full name", text: "Udit Awasthi" });
      await session.computer({ action: "click", query: "TypeScript" });
      await session.computer({
        action: "set_checked",
        query: "Cursor",
        values: ["Cursor", "Git", "Docker"],
      });
      await session.computer({
        action: "select_option",
        query: "Experience level",
        text: "Intermediate",
      });
      await session.computer({ action: "click", query: "4" });
      await session.computer({
        action: "set_date",
        query: "Preferred demo date",
        text: "2026-12-15",
      });
      await session.computer({ action: "set_time", query: "Hour", text: "18:30" });
      await session.computer({
        action: "type",
        query: "Your answer",
        text: "AgentOS can fill forms.",
      });

      const state = await page.evaluate(() => {
        const checked = (label: string) =>
          document.querySelector(`[role="checkbox"][aria-label="${label}"]`)?.getAttribute(
            "aria-checked",
          );
        return {
          name: (document.getElementById("full-name") as HTMLInputElement | null)?.value,
          lang: document
            .querySelector('[role="radio"][aria-label="TypeScript"]')
            ?.getAttribute("aria-checked"),
          cursor: checked("Cursor"),
          git: checked("Git"),
          docker: checked("Docker"),
          figma: checked("Figma"),
          level: document.getElementById("level-label")?.textContent?.trim(),
          rating: document
            .querySelector('[role="radiogroup"][aria-label="Rating"] [aria-checked="true"]')
            ?.getAttribute("aria-label"),
          date: (document.getElementById("demo-date") as HTMLInputElement | null)?.value,
          hour: (document.getElementById("hour") as HTMLInputElement | null)?.value,
          minute: (document.getElementById("minute") as HTMLInputElement | null)?.value,
          project: (document.getElementById("project") as HTMLTextAreaElement | null)?.value,
        };
      });
      expect(state.name).toBe("Udit Awasthi");
      expect(state.lang).toBe("true");
      expect(state.cursor).toBe("true");
      expect(state.git).toBe("true");
      expect(state.docker).toBe("true");
      expect(state.figma).toBe("false");
      expect(state.level).toBe("Intermediate");
      expect(state.rating).toBe("4");
      expect(state.date).toBe("2026-12-15");
      expect(state.hour).toMatch(/18|06/);
      expect(state.minute).toBe("30");
      expect(state.project).toContain("AgentOS");

      await session.computer({ action: "click", query: "Submit" });
      await page.waitForTimeout(300);
      const recorded = await page.evaluate(
        () => document.getElementById("done")?.textContent?.trim() ?? "",
      );
      expect(recorded).toMatch(/Your response has been recorded/i);
    });
  });
});
