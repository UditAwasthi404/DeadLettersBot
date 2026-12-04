/**
 * Capture Contour / Minimal verification frames with Playwright.
 * Writes PNGs under packages/desktop/.tmp-contour-shots (gitignored via .tmp*).
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, ".tmp-contour-shots");
mkdirSync(outDir, { recursive: true });

const html = `<!doctype html>
<html data-ui-theme="contour" data-theme="dark">
<head>
<meta charset="utf-8"/>
<style>
  :root {
    --contour-charcoal:#1A1A1C; --contour-surface:#232326; --contour-raised:#2C2C30;
    --contour-lime:#C8F169; --contour-coral:#FF6F59; --contour-lavender:#B9A7F5;
    --contour-aqua:#6FD6D0; --contour-olive:#8A9A5B; --contour-text:#F3EFE8; --contour-muted:#A9A5A0;
    --font-display: Georgia, serif; --font-body: system-ui, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin:0; font-family: var(--font-body); background: var(--contour-charcoal); color: var(--contour-text); }
  .shell { display:grid; grid-template-columns: 220px 1fr 280px; min-height:100vh; }
  .side { background:#161618; padding:16px; display:grid; gap:8px; align-content:start; }
  .pill { border-radius:999px; padding:10px 14px; background: color-mix(in srgb, var(--contour-lime) 22%, var(--contour-raised)); }
  .main { padding:20px; display:grid; gap:12px; align-content:start; }
  .msg { background: var(--contour-raised); border-radius:20px; padding:14px 16px; max-width:420px; }
  .activity { border:1px solid rgba(255,255,255,.08); border-radius:20px; padding:10px 12px; display:flex; gap:8px; align-items:center; }
  .tag { background: color-mix(in srgb, var(--contour-lavender) 28%, transparent); border-radius:999px; padding:2px 10px; font-size:12px; }
  .right { padding:16px; }
  .card { background: var(--contour-surface); border-radius:20px; padding:16px; border:1px solid rgba(255,255,255,.08); box-shadow:0 18px 48px rgba(0,0,0,.42); }
  .composer { display:flex; gap:8px; margin-top:12px; padding:12px; border-radius:24px; background:var(--contour-surface); box-shadow: inset 0 1px 0 rgba(255,255,255,.05); }
  .send { background:var(--contour-lime); color:#1A1A1C; border:0; border-radius:999px; padding:10px 16px; font-weight:700; }
  .computer { border-radius:24px; border:1px solid rgba(255,255,255,.08); padding:12px; background:var(--contour-surface); position:relative; min-height:220px; }
  .take { position:absolute; left:50%; bottom:16px; transform:translateX(-50%); display:flex; gap:8px; align-items:center; padding:8px 12px; border-radius:999px; background: color-mix(in srgb, var(--contour-coral) 88%, #1a1a1c); color:#1a1a1c; }
  .wrapped { width:270px; aspect-ratio:9/16; border-radius:24px; background:#1A1A1C; padding:20px; border:1px solid rgba(255,255,255,.08); display:grid; gap:10px; }
  .wrapped strong { font-family: var(--font-display); font-size:28px; color:var(--contour-lime); }
  .settings { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
  .choice { border-radius:20px; padding:16px; border:1px solid rgba(255,255,255,.08); background:var(--contour-surface); }
  .choice.active { box-shadow:0 0 0 2px color-mix(in srgb, var(--contour-lime) 25%, transparent); }
  body.minimal { background:#fff; color:#3c3c3c; }
  body.minimal .side { background:#f7f7f7; }
  body.minimal .pill { background:#d7ffb8; color:#131f24; }
  body.minimal .msg, body.minimal .card, body.minimal .composer, body.minimal .computer, body.minimal .choice { background:#fff; border:2px solid #e5e5e5; color:#3c3c3c; box-shadow:none; }
  body.minimal .send { background:#58cc02; }
</style>
</head>
<body>
  <div class="shell" id="app">
    <aside class="side"><div class="pill">Chat</div><div>Memory</div><div>Appearance</div></aside>
    <main class="main">
      <div class="msg">Summarize the invoice and file it.</div>
      <div class="activity">Looking at the screen <span class="tag">screenshot</span></div>
      <div class="composer"><input style="flex:1;border:0;background:transparent;color:inherit" value="Next step…" /><button class="send">Send</button></div>
      <section class="computer"><div style="opacity:.6">Computer view</div><div class="take">Take control</div></section>
      <section class="settings">
        <div class="choice">Minimal</div>
        <div class="choice active">Contour</div>
      </section>
    </main>
    <aside class="right"><div class="card"><h3 style="font-family:var(--font-display);margin:0 0 8px">Plan</h3><p style="margin:0;color:var(--contour-muted)">Open form → fill → submit</p></div></aside>
  </div>
  <div style="display:flex;gap:16px;padding:24px;background:#0e0e10" id="wrapped-row">
    <article class="wrapped"><div>Your run as a map</div><strong>example.com</strong><div>docs.example.org</div></article>
    <article class="wrapped"><div>Agent Status</div><strong>Form Whisperer</strong><div>From this run’s real behaviour</div></article>
  </div>
</body>
</html>`;

const sizes = [
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1920x1080", width: 1920, height: 1080 },
];

const browser = await chromium.launch();
for (const size of sizes) {
  const page = await browser.newPage({ viewport: size });
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  await page.screenshot({ path: join(outDir, `contour-chat-${size.name}.png`), fullPage: true });
  await page.evaluate(() => {
    document.documentElement.dataset.uiTheme = "minimal";
    document.body.classList.add("minimal");
  });
  await page.screenshot({ path: join(outDir, `minimal-chat-${size.name}.png`), fullPage: true });
  await page.close();
}
await browser.close();
console.log(`Wrote Contour verification shots to ${outDir}`);
