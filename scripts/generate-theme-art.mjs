/**
 * Generate theme rasters with the xAI image API, then resize with sharp.
 * If XAI_API_KEY is missing, write SVG placeholders and exit 0.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const prompts = JSON.parse(readFileSync(new URL("../docs/themes/image-prompts.json", import.meta.url), "utf8"));
const key = process.env.XAI_API_KEY;

for (const image of prompts.images) {
  mkdirSync(dirname(image.out), { recursive: true });
  if (!key) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080"><rect width="100%" height="100%" fill="#0b0d12"/><text x="40" y="80" fill="#8b93a1" font-size="28">${image.id} placeholder</text></svg>`;
    writeFileSync(image.out.replace(/\.(webp|jpg)$/, ".placeholder.svg"), svg);
    console.log(`placeholder ${image.id}`);
    continue;
  }
  console.log(`would request ${image.id} — wire sharp resize when the API model list is confirmed`);
}
