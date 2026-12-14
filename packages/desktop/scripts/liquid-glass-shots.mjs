import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "design", "screenshots");
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.addInitScript(() => {
  localStorage.setItem("agentos:theme", "dark");
  localStorage.setItem("agentos:glass", "on");
});
await page.goto("http://127.0.0.1:5173/preview.html", { waitUntil: "networkidle", timeout: 30000 });
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(out, "welcome-dark.png") });

const chats = page.locator(".duo-sb-filters button", { hasText: "Chats" });
if ((await chats.count()) > 0) await chats.first().click();
await page.waitForTimeout(200);
await page.locator(".sp-left").screenshot({ path: path.join(out, "sidebar-chats-dark.png") });

const agents = page.locator(".duo-sb-filters button", { hasText: "Agents" });
if ((await agents.count()) > 0) await agents.first().click();
await page.waitForTimeout(200);
await page.locator(".sp-left").screenshot({ path: path.join(out, "sidebar-agents-dark.png") });

await page.evaluate(() => {
  document.documentElement.dataset.theme = "light";
  document.documentElement.style.colorScheme = "light";
});
await page.waitForTimeout(200);
await page.screenshot({ path: path.join(out, "welcome-light.png") });

const settings = page.getByRole("button", { name: "Settings" });
if ((await settings.count()) > 0) await settings.first().click();
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(out, "settings-light.png") });

const fps = await page.evaluate(async () => {
  const list = document.querySelector(".duo-sb-bots") || document.querySelector(".sp-scroll");
  if (!list) return { fps: 0, reason: "no list" };
  const frames = [];
  let raf = 0;
  const start = performance.now();
  await new Promise((resolve) => {
    const tick = (now) => {
      frames.push(now);
      list.scrollTop += 8;
      if (now - start < 1000) raf = requestAnimationFrame(tick);
      else resolve();
    };
    raf = requestAnimationFrame(tick);
  });
  cancelAnimationFrame(raf);
  const elapsed = (frames.at(-1) ?? start) - (frames[0] ?? start);
  const fps = elapsed > 0 ? ((frames.length - 1) * 1000) / elapsed : 0;
  return { fps: Math.round(fps), frames: frames.length };
});
console.log("scroll", JSON.stringify(fps));
await browser.close();
console.log("shots", out);
