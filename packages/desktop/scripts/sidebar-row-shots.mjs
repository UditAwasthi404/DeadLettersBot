import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(__dirname, "..", ".tmp-sidebar-row-shots");
const phase = process.argv[2] === "after" ? "after" : "before";

await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const widths = [240, 300, 400];
const themes = ["dark", "light"];

for (const theme of themes) {
  for (const w of widths) {
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    await page.addInitScript((t) => {
      localStorage.setItem("agentos:theme", t);
    }, theme);
    await page.goto("http://127.0.0.1:5173/preview.html", {
      waitUntil: "networkidle",
      timeout: 30000,
    });
    await page.waitForTimeout(500);
    await page.evaluate((width) => {
      document.documentElement.dataset.theme = localStorage.getItem("agentos:theme") || "dark";
      document.documentElement.style.colorScheme =
        document.documentElement.dataset.theme === "light" ? "light" : "dark";
      const shell = document.querySelector(".app-shell");
      if (shell instanceof HTMLElement) shell.style.setProperty("--left-w", `${width}px`);
      const left = document.querySelector(".sp-left");
      if (left instanceof HTMLElement) left.style.width = `${width}px`;
    }, w);

    const chats = page.locator(".duo-sb-filters button", { hasText: "Chats" });
    if ((await chats.count()) > 0) await chats.first().click();
    await page.waitForTimeout(250);
    const sidebar = page.locator(".sp-left").first();
    await sidebar.screenshot({ path: path.join(out, `${phase}-chats-${theme}-${w}.png`) });

    const agents = page.locator(".duo-sb-filters button", { hasText: "Agents" });
    if ((await agents.count()) > 0) await agents.first().click();
    await page.waitForTimeout(200);
    await sidebar.screenshot({ path: path.join(out, `${phase}-agents-${theme}-${w}.png`) });

    await page.close();
    console.log(phase, theme, w);
  }
}

await browser.close();
console.log(`DONE ${phase} shots`);
