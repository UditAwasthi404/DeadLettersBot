import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, ".tmp-spotify-shots");
mkdirSync(outDir, { recursive: true });

const html = `<!doctype html>
<html data-theme="dark">
<head>
<meta charset="utf-8"/>
<style>
:root{--bg-base:#000;--bg-panel:#121212;--bg-card:#181818;--bg-highlight:#2a2a2a;--accent:#1ed760;--text:#fff;--sub:#b3b3b3}
*{box-sizing:border-box}body{margin:0;background:var(--bg-base);color:var(--text);font:14px/1.5 Figtree,system-ui}
.shell{display:grid;grid-template-rows:40px 1fr;height:100vh}
.body{display:grid;grid-template-columns:280px minmax(480px,1fr) 340px;grid-template-rows:1fr 72px;gap:8px;padding:8px;min-height:0}
.panel{background:var(--bg-panel);border-radius:8px;overflow:hidden;min-height:0}
.left{padding:12px}.main{padding:24px;position:relative}.right{padding:16px}
.player{grid-column:1/-1;display:grid;grid-template-columns:1fr 1.2fr 1fr;align-items:center;padding:0 16px;background:var(--bg-panel);border-radius:8px}
.row{height:64px;display:flex;gap:12px;align-items:center;padding:8px;border-radius:8px}.row.active{background:var(--bg-highlight)}
.avatar{width:48px;height:48px;border-radius:6px;background:var(--accent);color:#000;display:grid;place-items:center;font-weight:800}
.chip{display:inline-flex;height:32px;padding:0 12px;border-radius:9999px;background:var(--bg-highlight);align-items:center;margin:0 6px 8px 0}
.chip.on{background:#fff;color:#000}
.composer{position:absolute;left:16px;right:16px;bottom:16px;height:56px;border-radius:9999px;background:#242424;display:flex;align-items:center;padding:0 8px 0 16px}
.send{width:40px;height:40px;border-radius:9999px;background:var(--accent);border:0;margin-left:auto}
.progress{height:4px;background:#4d4d4d;border-radius:9999px;width:70%}.progress>i{display:block;height:100%;width:35%;background:#fff;border-radius:inherit}
.hero{font-size:48px;font-weight:900;letter-spacing:-.04em;margin:24px 0 8px}
.user{margin-left:auto;background:var(--bg-highlight);border-radius:18px;padding:12px 16px;max-width:60%}
.take{aspect-ratio:16/9;background:#000;border-radius:8px;display:grid;place-items:center;color:var(--sub)}
.rail .body{grid-template-columns:72px minmax(480px,1fr) 340px}
.running .progress>i{width:62%;background:var(--accent)}
</style>
</head>
<body>
<div class="shell" id="root">
  <div style="height:40px"></div>
  <div class="body">
    <aside class="panel left" id="left"><div class="chip on">Agents</div><div class="chip">Chats</div><div class="row active"><div class="avatar">A</div><div><strong>Atlas</strong><div style="color:var(--sub)">Agent · Running</div></div></div></aside>
    <main class="panel main" id="main"><div class="hero">Atlas</div><p style="color:var(--sub)">Ask anything. The agent works in the computer on the right.</p><div class="user">Summarize the invoice</div><div class="composer">Message Atlas…<button class="send"></button></div></main>
    <aside class="panel right" id="right"><strong>Now playing</strong><div class="take" style="margin-top:12px">Computer</div><button style="margin-top:12px;height:48px;border:0;border-radius:9999px;background:var(--accent);font-weight:700;width:100%">Take over</button></aside>
    <footer class="player" id="player"><div>Atlas · Working</div><div class="progress"><i></i></div><div style="text-align:right;color:var(--sub)">gpt-4.1</div></footer>
  </div>
</div>
</body></html>`;

const browser = await chromium.launch();
const shots = [
  { name: "idle-chat", width: 1440, height: 900, cls: "" },
  { name: "running-task", width: 1920, height: 1080, cls: "running" },
  { name: "takeover", width: 1440, height: 900, cls: "", takeover: true },
  { name: "collapsed-rail", width: 1024, height: 576, cls: "rail" },
];

for (const shot of shots) {
  const page = await browser.newPage({ viewport: { width: shot.width, height: shot.height } });
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  if (shot.cls) await page.evaluate((cls) => document.body.classList.add(cls), shot.cls);
  if (shot.takeover) {
    await page.evaluate(() => {
      document.getElementById("main").innerHTML =
        '<div class="take" style="height:100%">Take over · 16:9</div>';
    });
  }
  await page.screenshot({ path: join(outDir, `${shot.name}-${shot.width}x${shot.height}.png`) });
  await page.close();
}
await browser.close();
console.log(`Wrote Spotify verification shots to ${outDir}`);
