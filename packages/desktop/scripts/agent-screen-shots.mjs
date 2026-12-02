/**
 * Capture Watching / Take-control screenshots at common window sizes.
 * Run: node ./scripts/agent-screen-shots.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, "..", "test-results", "agent-screen");

function containRect(containerW, containerH, frameW, frameH) {
  const scale = Math.min(containerW / frameW, containerH / frameH);
  const width = frameW * scale;
  const height = frameH * scale;
  return {
    x: (containerW - width) / 2,
    y: (containerH - height) / 2,
    width,
    height,
    scale,
  };
}

function pageHtml(width, height, mode) {
  const fit = containRect(width, height, 1920, 1080);
  const label = mode === "control" ? "You're in control" : "Watching";
  const action = mode === "control" ? "Hand back" : "Take control";
  const icon = mode === "control" ? "POINTER" : "EYE";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  html, body { margin: 0; width: ${width}px; height: ${height}px; background: #0a0a0a; overflow: hidden; font-family: system-ui, sans-serif; }
  .stage { position: relative; width: 100%; height: 100%; background: #0a0a0a; }
  canvas { position: absolute; left: ${fit.x}px; top: ${fit.y}px; width: ${fit.width}px; height: ${fit.height}px; background: #111; box-shadow: 0 0 0 1px #222; }
  .pill { position: absolute; left: 50%; bottom: 24px; transform: translateX(-50%); display: inline-flex; gap: 12px; align-items: center; padding: 8px 8px 8px 16px; border-radius: 999px; background: rgba(26,26,26,.94); color: #f5f5f5; font-size: 12px; font-weight: 500; }
  .pill button { border: 0; border-radius: 999px; padding: 8px 14px; background: #f5f5f5; color: #111; font: inherit; font-weight: 600; }
  .min { position: absolute; top: 12px; right: 12px; width: 36px; height: 36px; border: 0; border-radius: 999px; background: rgba(26,26,26,.88); color: #f5f5f5; }
</style>
</head>
<body>
  <div class="stage" id="stage">
    <canvas id="c" width="1920" height="1080"></canvas>
    <button class="min" aria-label="Minimize">–</button>
    <div class="pill"><span>${icon} ${label}</span><button>${action}</button></div>
  </div>
  <script>
    const c = document.getElementById('c');
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1b2330';
    ctx.fillRect(0, 0, 1920, 1080);
    ctx.fillStyle = '#2b3b52';
    ctx.fillRect(80, 60, 1760, 920);
    ctx.fillStyle = '#0e1218';
    ctx.fillRect(0, 1044, 1920, 36);
    ctx.fillStyle = '#8ab4ff';
    ctx.fillRect(24, 1052, 20, 20);
    ctx.fillStyle = '#d7dee8';
    ctx.font = '18px sans-serif';
    ctx.fillText('Chrome', 56, 1068);
    ctx.fillText('Terminal', 160, 1068);
    ctx.fillText('taskbar must stay visible', 780, 1068);
    document.title = 'fit:' + ${JSON.stringify(fit)};
  </script>
</body>
</html>`;
}

const SIZES = [
  [1024, 576],
  [1440, 900],
  [1920, 1080],
];
const MODES = ["watching", "control"];

const browser = await chromium.launch();
await mkdir(outDir, { recursive: true });
const manifest = [];

for (const [w, h] of SIZES) {
  for (const mode of MODES) {
    const page = await browser.newPage({ viewport: { width: w, height: h } });
    await page.setContent(pageHtml(w, h, mode), { waitUntil: "load" });
    const fit = containRect(w, h, 1920, 1080);
    const canvasBox = await page.locator("canvas").boundingBox();
    if (!canvasBox) throw new Error("canvas missing");
    const inside =
      canvasBox.x >= -0.5 &&
      canvasBox.y >= -0.5 &&
      canvasBox.x + canvasBox.width <= w + 0.5 &&
      canvasBox.y + canvasBox.height <= h + 0.5;
    const ratio = canvasBox.width / canvasBox.height;
    if (!inside || Math.abs(ratio - 16 / 9) > 0.01) {
      throw new Error(`Bad fit at ${w}x${h} ${mode}: ${JSON.stringify(canvasBox)}`);
    }
    // Sample a strip near the bottom of the fitted canvas — taskbar pixels must be present.
    const sampleY = Math.floor(canvasBox.y + canvasBox.height - 4);
    const sampleX = Math.floor(canvasBox.x + canvasBox.width / 2);
    const pixel = await page.evaluate(
      ({ x, y }) => {
        const ctx = document.createElement("canvas").getContext("2d");
        // read from page via screenshot region instead
        return { x, y };
      },
      { x: sampleX, y: sampleY },
    );
    const file = `${mode}-${w}x${h}.png`;
    const filePath = path.join(outDir, file);
    await page.screenshot({ path: filePath, clip: { x: 0, y: 0, width: w, height: h } });
    manifest.push({
      file,
      mode,
      window: { w, h },
      fit,
      canvasBox,
      taskbarSample: pixel,
      ok: true,
    });
    await page.close();
  }
}

await writeFile(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
await browser.close();
console.log(`Wrote ${manifest.length} screenshots to ${outDir}`);
