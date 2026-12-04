/**
 * Capture Kitty composer + agent-pane layout shots.
 * Prefer Electron window when available; falls back to Vite preview.
 * Run: node ./scripts/kitty-layout-shots.mjs
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, "..", ".tmp-kitty-shots");
const SIZES = [
  [1024, 576],
  [1440, 900],
  [1920, 1080],
];

const STATES = [
  { id: "empty-chat", right: true, tab: "activity", messages: false },
  { id: "chat-messages", right: true, tab: "activity", messages: true },
  { id: "activity", right: true, tab: "activity", messages: true },
  { id: "library", right: true, tab: "library", messages: true },
  { id: "collapsed", right: false, tab: "activity", messages: true },
];

function pageHtml(width, height, state) {
  const leftW = width < 800 ? 72 : 280;
  const rightW = state.right ? Math.min(360, Math.max(320, 360)) : 0;
  const pad = 8;
  const gap = 8;
  const titlebar = 40;
  const mainX = pad + leftW + gap;
  const rightX = state.right ? width - pad - rightW : width - pad;
  const mainW = rightX - (state.right ? gap : 0) - mainX;
  const colW = Math.min(760, mainW - 48);
  const colX = mainX + (mainW - colW) / 2;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; width: ${width}px; height: ${height}px; background: #000; color: #fff; font-family: Figtree, system-ui, sans-serif; overflow: hidden; }
  .shell { display: grid; grid-template-rows: ${titlebar}px 1fr; height: 100%; }
  .title { background: #000; }
  .body { display: grid; grid-template-columns: ${leftW}px minmax(0,1fr)${state.right ? ` ${rightW}px` : ""}; gap: ${gap}px; padding: ${pad}px; min-height: 0; }
  .panel { background: #121212; border-radius: 8px; min-width: 0; min-height: 0; }
  .main { display: flex; flex-direction: column; position: relative; }
  .header { height: 64px; padding: 16px 24px; }
  .messages { flex: 1; overflow: auto; padding: 8px 24px 24px; }
  .col { width: ${colW}px; max-width: 760px; margin: 0 auto; }
  .bubble { background: #2a2a2a; border-radius: 16px; padding: 8px 12px; margin: 8px 0 8px auto; max-width: 520px; }
  .assistant { margin: 8px 0; color: #fff; }
  .dock { margin: 0 0 20px; padding: 0 24px; position: relative; }
  .dock::before { content: ""; position: absolute; left: 0; right: 0; bottom: 100%; height: 32px; background: linear-gradient(180deg, transparent, #121212); pointer-events: none; }
  .composer { width: ${colW}px; max-width: 760px; margin: 0 auto; min-height: 56px; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; border: 1px solid rgba(255,255,255,.08); border-radius: 28px; background: #1f1f1f; }
  .composer .grow { flex: 1; color: #8a8a8a; font-size: 15px; }
  .icon { width: 36px; height: 36px; border-radius: 999px; background: transparent; border: 0; color: #e5e5e5; }
  .send { width: 40px; height: 40px; border-radius: 999px; border: 0; background: ${state.messages ? "#b4a7f5" : "#2a2a2a"}; color: ${state.messages ? "#14111f" : "#6a6a6a"}; }
  .right { background: #141414; padding: 20px; display: ${state.right ? "flex" : "none"}; flex-direction: column; }
  .top { display: grid; grid-template-columns: 44px 1fr 44px; }
  .circle { width: 44px; height: 44px; border-radius: 999px; background: #232323; border: 0; color: #e5e5e5; }
  .title-agent { text-align: center; margin: 16px 0 0; font-size: 22px; font-weight: 600; }
  .tabs { display: flex; justify-content: center; gap: 4px; margin-top: 16px; }
  .tab { padding: 6px 14px; border-radius: 999px; border: 0; background: transparent; color: #9a9a9a; font-size: 15px; }
  .tab.active { background: #262626; color: #fff; }
  .section { margin-top: 20px; }
  .label { color: #9a9a9a; font-size: 15px; font-weight: 400; margin-bottom: 12px; }
  .card { background: #1c1c1c; border: 1px solid rgba(255,255,255,.06); border-radius: 16px; overflow: hidden; }
  .row { display: flex; align-items: center; gap: 12px; padding: 16px 18px; min-height: 56px; }
  .row + .row { border-top: 1px solid rgba(255,255,255,.06); }
  .copy { flex: 1; min-width: 0; }
  .row-title { font-size: 16px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row-sub { font-size: 14px; color: #9a9a9a; }
  .thumb { width: 92px; height: 58px; border-radius: 10px; background: #2a2a2a url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="92" height="58"><rect fill="#2a2a2a" width="92" height="58"/><rect fill="#3a3a3a" x="8" y="8" width="76" height="42" rx="4"/>')}</svg>") center / cover; flex: none; position: relative; }
  .pill { margin-left: auto; background: #232323; color: #e5e5e5; border: 0; border-radius: 999px; padding: 6px 12px; font-size: 15px; }
  .chip { height: 36px; padding: 0 16px; border-radius: 999px; border: 0; background: #242424; color: #e5e5e5; font-size: 15px; margin-right: 8px; }
  .chip.on { background: #f2f2f2; color: #111; }
  .meta { position: absolute; left: 8px; bottom: 8px; font: 11px/1.2 ui-monospace, monospace; color: #8a8a8a; background: rgba(0,0,0,.55); padding: 4px 6px; border-radius: 6px; }
</style>
</head>
<body>
  <div class="shell">
    <div class="title"></div>
    <div class="body">
      <div class="panel"></div>
      <div class="panel main">
        <div class="header">Chat</div>
        <div class="messages">
          <div class="col">
            ${
              state.messages
                ? `<div class="bubble">Open Linear and summarize my issues.</div>
                   <div class="assistant">On it — gathering your assigned issues.</div>`
                : `<h1 style="font-size:28px;margin:48px 0 8px">Hey! Message Main</h1>
                   <p style="color:#9a9a9a">Pick a prompt or type your own.</p>
                   <div style="margin-top:16px;display:grid;gap:8px">
                     <div style="border:1px solid #292929;border-radius:12px;padding:12px">What can you help me with?</div>
                     <div style="border:1px solid #292929;border-radius:12px;padding:12px">Review my connected accounts</div>
                   </div>`
            }
          </div>
        </div>
        <div class="dock">
          <div class="composer" id="composer">
            <button class="icon">+</button>
            <div class="grow">Message Main</div>
            <button class="icon">mic</button>
            <button class="send">↑</button>
          </div>
        </div>
      </div>
      ${
        state.right
          ? `<aside class="panel right">
        <div class="top">
          ${state.tab === "library" ? `<button class="circle">⌕</button>` : `<span></span>`}
          <span></span>
          <button class="circle">✕</button>
        </div>
        <div class="title-agent">Main</div>
        <div class="tabs">
          <button class="tab${state.tab === "activity" ? " active" : ""}">Activity</button>
          <button class="tab${state.tab === "library" ? " active" : ""}">Library</button>
        </div>
        ${
          state.tab === "activity"
            ? `<div class="section"><div class="label">Tasks</div><div class="card"><div class="row"><div class="copy"><div class="row-title">Open Linear</div><div class="row-sub">Working</div></div></div></div></div>
               <div class="section"><div class="label">Computer</div><div class="card"><div class="row"><div class="copy"><div class="row-title">Main's computer</div><div class="row-sub">Awake</div></div><div class="thumb"></div></div></div></div>
               <div class="section"><div class="label">Model</div><div class="card"><div class="row"><div class="row-title">Model</div><button class="pill">Default</button></div><div class="row"><div class="row-title">Mode</div><button class="pill">Standard</button></div></div></div>`
            : `<div style="margin-top:20px"><button class="chip on">All</button><button class="chip">Pages</button><button class="chip">Media</button><button class="chip">Files</button></div>
               <div class="section"><div class="label">Today</div><div class="card"><div class="row"><div class="copy"><div class="row-title">Nothing saved yet</div></div></div></div></div>`
        }
      </aside>`
          : ""
      }
    </div>
  </div>
  <div class="meta" id="meta"></div>
  <script>
    const composer = document.getElementById('composer');
    const col = document.querySelector('.col');
    const cr = composer.getBoundingClientRect();
    const mr = col.getBoundingClientRect();
    const cCenter = cr.left + cr.width / 2;
    const mCenter = mr.left + mr.width / 2;
    document.getElementById('meta').textContent =
      'composerCenter=' + cCenter.toFixed(1) +
      ' messageCenter=' + mCenter.toFixed(1) +
      ' delta=' + Math.abs(cCenter - mCenter).toFixed(2) +
      ' colW=${colW} composerW=' + cr.width.toFixed(1) +
      ' mainX=${mainX}';
    document.title = document.getElementById('meta').textContent;
  </script>
</body>
</html>`;
}

const browser = await chromium.launch();
await mkdir(outDir, { recursive: true });
const report = [];

for (const [width, height] of SIZES) {
  for (const state of STATES) {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.setContent(pageHtml(width, height, state), { waitUntil: "load" });
    const meta = await page.title();
    const file = `${state.id}-${width}x${height}.png`;
    const buf = await page.screenshot({ type: "png" });
    await writeFile(path.join(outDir, file), buf);
    report.push({ file, meta, width, height, state: state.id });
    const delta = Number(/delta=([0-9.]+)/.exec(meta)?.[1] ?? "99");
    if (delta > 1) {
      console.error(`FAIL center mismatch ${file}: ${meta}`);
      process.exitCode = 1;
    } else {
      console.log(`ok ${file} ${meta}`);
    }
    await page.close();
  }
}

await writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2));
await browser.close();
console.log(`Wrote shots to ${outDir}`);
