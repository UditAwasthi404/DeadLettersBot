import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(__dirname, "..", ".tmp-kitty-shots");
await mkdir(out, { recursive: true });

const browser = await chromium.launch();
const sizes = [
  [1024, 576],
  [1440, 900],
  [1920, 1080],
];

for (const [w, h] of sizes) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.goto("http://127.0.0.1:5173/preview.html", {
    waitUntil: "networkidle",
    timeout: 30000,
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(out, `preview-idle-${w}x${h}.png`) });

  const lib = page.getByRole("tab", { name: "Library" });
  if ((await lib.count()) > 0) await lib.click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(out, `preview-library-${w}x${h}.png`) });

  const act = page.getByRole("tab", { name: "Activity" });
  if ((await act.count()) > 0) await act.click();

  const metrics = await page.evaluate(() => {
    const composer = document.querySelector(".composer");
    const column =
      document.querySelector(".welcome") ||
      document.querySelector(".suggestion-row") ||
      document.querySelector(".messages .message") ||
      document.querySelector(".messages");
    if (!composer || !column) return { ok: false };
    const cr = composer.getBoundingClientRect();
    const mr = column.getBoundingClientRect();
    const composerCenter = cr.left + cr.width / 2;
    const messageCenter = mr.left + mr.width / 2;
    return {
      ok: true,
      composerCenter,
      messageCenter,
      delta: Math.abs(composerCenter - messageCenter),
      composerWidth: cr.width,
    };
  });
  console.log(`${w}x${h}`, JSON.stringify(metrics));
  if (metrics.ok && metrics.delta > 1) {
    console.error(`FAIL center mismatch at ${w}x${h}`);
    process.exitCode = 1;
  }

  await page.locator(".sp-agent-circle[aria-label='Hide agent panel']").click();
  await page.waitForTimeout(200);
  const collapsedMetrics = await page.evaluate(() => {
    const composer = document.querySelector(".composer");
    const column =
      document.querySelector(".welcome") ||
      document.querySelector(".suggestion-row") ||
      document.querySelector(".messages");
    if (!composer || !column) return { ok: false };
    const cr = composer.getBoundingClientRect();
    const mr = column.getBoundingClientRect();
    return {
      ok: true,
      delta: Math.abs(cr.left + cr.width / 2 - (mr.left + mr.width / 2)),
      composerCenter: cr.left + cr.width / 2,
      messageCenter: mr.left + mr.width / 2,
    };
  });
  console.log(`${w}x${h} collapsed`, JSON.stringify(collapsedMetrics));
  if (collapsedMetrics.ok && collapsedMetrics.delta > 1) {
    console.error(`FAIL collapsed center mismatch at ${w}x${h}`);
    process.exitCode = 1;
  }
  await page.screenshot({ path: path.join(out, `preview-collapsed-${w}x${h}.png`) });

  const show = page.getByRole("main").getByLabel("Show agent panel");
  if ((await show.count()) > 0) await show.click();
  await page.waitForTimeout(200);
  await page.close();
}

await browser.close();
console.log(`Wrote preview shots to ${out}`);
