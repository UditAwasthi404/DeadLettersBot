import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const root = "D:/CODE/DeadLettersBot/docs/design/screenshots/fixtures";
const scenes = ["empty", "streaming", "long", "tools", "error", "offline", "attachments", "inspector", "sidebar", "send", "onboard"];
await mkdir(root, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
for (const theme of ["dark", "light"]) {
  for (const scene of scenes) {
    await page.goto(`http://127.0.0.1:5173/fixtures.html?theme=${theme}&scene=${scene}`, {
      waitUntil: "networkidle",
    });
    await page.locator("main").waitFor();
    await page.screenshot({ path: `${root}/${theme}-${scene}.png` });
  }
}
await browser.close();
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`wrote ${scenes.length * 2} shots to ${root}`);
