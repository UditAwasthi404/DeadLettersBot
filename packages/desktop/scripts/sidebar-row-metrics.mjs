import { chromium } from "playwright";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
await page.addInitScript(() => localStorage.setItem("agentos:theme", "dark"));
await page.goto("http://127.0.0.1:5173/preview.html", {
  waitUntil: "networkidle",
  timeout: 30000,
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  document.querySelector(".app-shell")?.style.setProperty("--left-w", "300px");
  const left = document.querySelector(".sp-left");
  if (left instanceof HTMLElement) left.style.width = "300px";
});

const filterButtons = await page.locator(".duo-sb-filters button").allTextContents();
console.log("filters", filterButtons);

const chatsTab = page.locator(".duo-sb-filters button", { hasText: "Chats" });
if ((await chatsTab.count()) > 0) await chatsTab.first().click();
await page.waitForTimeout(200);

const chat = await page.evaluate(() => {
  const left = document.querySelector(".sp-left");
  const row = document.querySelector(".duo-sb-chat-row.is-selected");
  const unsel = document.querySelector(".duo-sb-chat-row:not(.is-selected)");
  const btn = document.querySelector(".duo-sb-chat.is-selected");
  const name = document.querySelector(".duo-sb-chat .duo-sb-bot-name");
  const meta = document.querySelector(".duo-sb-chat .duo-sb-bot-meta");
  const time = document.querySelector(".duo-sb-chat .duo-sb-bot-time");
  const del = document.querySelector(".duo-sb-chat-row .duo-sb-bot-delete");
  const nav = document.querySelector(".duo-sb-nav-btn");
  return {
    leftW: left?.getBoundingClientRect().width,
    rowW: row?.getBoundingClientRect().width,
    rowBg: row ? getComputedStyle(row).backgroundColor : null,
    btnW: btn?.getBoundingClientRect().width,
    btnDisplay: btn ? getComputedStyle(btn).display : null,
    grid: btn ? getComputedStyle(btn).gridTemplateColumns : null,
    selPad: btn ? getComputedStyle(btn).padding : null,
    unselPad: unsel?.querySelector(".duo-sb-bot")
      ? getComputedStyle(unsel.querySelector(".duo-sb-bot")).padding
      : null,
    nameW: name?.getBoundingClientRect().width,
    nameWs: name ? getComputedStyle(name).whiteSpace : null,
    metaW: meta?.getBoundingClientRect().width,
    timeText: time?.textContent,
    delW: del?.getBoundingClientRect().width,
    navW: nav?.getBoundingClientRect().width,
    nameRatio: name && row ? name.getBoundingClientRect().width / row.getBoundingClientRect().width : null,
  };
});
console.log("chat", JSON.stringify(chat, null, 2));

const agentsTab = page.locator(".duo-sb-filters button", { hasText: "Agents" });
if ((await agentsTab.count()) > 0) await agentsTab.first().click();
await page.waitForTimeout(200);

const agents = await page.evaluate(() => {
  const row = document.querySelector(".duo-sb-bot-row.is-selected");
  const btn = document.querySelector(".duo-sb-bot.is-selected");
  const name = document.querySelector(".duo-sb-bot.is-selected .duo-sb-bot-name");
  const copy = document.querySelector(".duo-sb-bot.is-selected .duo-sb-bot-copy");
  const avatar = document.querySelector(".duo-sb-bot.is-selected .agent-avatar");
  return {
    rowW: row?.getBoundingClientRect().width,
    rowBg: row ? getComputedStyle(row).backgroundColor : null,
    btnW: btn?.getBoundingClientRect().width,
    display: btn ? getComputedStyle(btn).display : null,
    grid: btn ? getComputedStyle(btn).gridTemplateColumns : null,
    nameW: name?.getBoundingClientRect().width,
    copyW: copy?.getBoundingClientRect().width,
    avatarW: avatar?.getBoundingClientRect().width,
    nameText: name?.textContent,
    nameWs: name ? getComputedStyle(name).whiteSpace : null,
  };
});
console.log("agents", JSON.stringify(agents, null, 2));

await browser.close();
