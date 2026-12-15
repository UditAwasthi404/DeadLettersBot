import { chromium } from "playwright";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
const pages = browser.contexts().flatMap((context) => context.pages());
const page = pages.find((entry) => entry.url().includes("5173") || entry.url().includes("index.html")) ?? pages[0];
console.log("page", page?.url(), "count", pages.length);
if (!page) {
  await browser.close();
  process.exit(1);
}
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
const info = await page.evaluate(() => {
  const left = document.querySelector(".sp-left");
  const main = document.querySelector(".sp-main");
  const shell = document.querySelector(".app-shell");
  const read = (node) => (node ? getComputedStyle(node).backgroundColor : null);
  const opaque = [];
  for (const node of document.querySelectorAll("body *")) {
    const style = getComputedStyle(node);
    const match = style.backgroundColor.match(/rgba?\(([^)]+)\)/);
    if (!match) continue;
    const parts = match[1].split(",").map((part) => Number(part.trim()));
    const alpha = parts.length === 4 ? parts[3] : 1;
    if (alpha < 0.7) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 200 || rect.height < 120) continue;
    opaque.push({
      tag: node.tagName,
      className: String(node.className).slice(0, 80),
      background: style.backgroundColor,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }
  return {
    url: location.href,
    opaque: opaque.slice(0, 12),
    glass: document.documentElement.dataset.glass,
    theme: document.documentElement.dataset.theme,
    material: document.documentElement.dataset.windowMaterial,
    platform: document.documentElement.dataset.platform,
    titlebar: document.documentElement.dataset.titlebar,
    html: read(document.documentElement),
    body: read(document.body),
    root: read(document.getElementById("root")),
    radix: read(document.querySelector(".radix-themes")),
    shell: read(shell),
    left: read(left),
    main: read(main),
    images: [".sp-main", ".sp-left", ".messages", ".chat-panel", ".sp-body", ".welcome"].map((selector) => {
      const node = document.querySelector(selector);
      if (!node) return { selector, missing: true };
      const style = getComputedStyle(node);
      return {
        selector,
        color: style.backgroundColor,
        image: style.backgroundImage.slice(0, 180),
      };
    }),
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
