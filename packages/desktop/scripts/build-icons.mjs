/**
 * Rasterize assets/icons/src/app-icon.svg into PNG sizes and a PNG-based .ico.
 * macOS .icns needs iconutil, so this writes an iconset folder of PNGs instead.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const svgPath = path.join(root, "assets", "icons", "src", "app-icon.svg");
const outDir = path.join(root, "assets", "icons", "export");
const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

function icoFromPngs(pngs) {
  const count = pngs.length;
  const header = 6 + 16 * count;
  let offset = header;
  const entries = [];
  const blobs = [];
  for (const { size, png } of pngs) {
    const dim = size >= 256 ? 0 : size;
    const entry = Buffer.alloc(16);
    entry.writeUInt8(dim, 0);
    entry.writeUInt8(dim, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    blobs.push(png);
    offset += png.length;
  }
  const dir = Buffer.alloc(6);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(count, 4);
  return Buffer.concat([dir, ...entries, ...blobs]);
}

await mkdir(outDir, { recursive: true });
await mkdir(path.join(outDir, "icon.iconset"), { recursive: true });
const svg = await readFile(svgPath, "utf8");
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(
  `<style>html,body{margin:0;background:transparent}</style>${svg}`,
  { waitUntil: "load" },
);
const pngs = [];
for (const size of sizes) {
  await page.setViewportSize({ width: size, height: size });
  const png = await page.locator("svg").screenshot({ omitBackground: true });
  const file = path.join(outDir, `icon-${size}.png`);
  await writeFile(file, png);
  if (size <= 256) pngs.push({ size, png });
  if (size === 16 || size === 32 || size === 128 || size === 256 || size === 512) {
    await writeFile(path.join(outDir, "icon.iconset", `icon_${size}x${size}.png`), png);
  }
  console.log(size);
}
await writeFile(path.join(outDir, "icon.ico"), icoFromPngs(pngs));
await browser.close();
console.log("wrote", path.join(outDir, "icon.ico"));
