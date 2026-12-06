#!/usr/bin/env node
/**
 * Packaged Playwright sidecar for the Tauri host.
 * Speaks one JSON object per line on stdout; reads JSON lines on stdin.
 */
import { createInterface } from "node:readline";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

let playwright = null;
let browser = null;
let page = null;

async function ensurePlaywright() {
  if (playwright) return true;
  try {
    playwright = require("playwright");
    return true;
  } catch {
    try {
      playwright = await import("playwright");
      return true;
    } catch {
      return false;
    }
  }
}

async function ensurePage() {
  const ok = await ensurePlaywright();
  if (!ok) throw new Error("playwright is not installed");
  if (!browser) {
    browser = await playwright.chromium.launch({ headless: true });
  }
  if (!page) {
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  }
  return page;
}

const hello = {
  type: "hello",
  protocolMajor: 1,
  protocolMinor: 0,
  capabilities: ["browser", "computer", "health", "playwright"],
  sidecarVersion: "0.2.0",
};

process.stdout.write(`${JSON.stringify(hello)}\n`);

async function handleRpc(msg) {
  const id = msg.id ?? null;
  const method = String(msg.method ?? "");
  const params = msg.params ?? {};
  try {
    let data = null;
    switch (method) {
      case "navigate": {
        const p = await ensurePage();
        await p.goto(String(params.url ?? "about:blank"), { waitUntil: "domcontentloaded" });
        data = { url: p.url() };
        break;
      }
      case "click": {
        const p = await ensurePage();
        if (params.selector) await p.click(String(params.selector));
        else if (typeof params.x === "number" && typeof params.y === "number") {
          await p.mouse.click(params.x, params.y);
        } else throw new Error("click requires selector or x/y");
        data = { ok: true };
        break;
      }
      case "type": {
        const p = await ensurePage();
        const text = String(params.text ?? "");
        if (params.selector) await p.fill(String(params.selector), text);
        else await p.keyboard.type(text);
        data = { ok: true };
        break;
      }
      case "fill": {
        const p = await ensurePage();
        await p.fill(String(params.selector ?? ""), String(params.value ?? ""));
        data = { ok: true };
        break;
      }
      case "screenshot": {
        const p = await ensurePage();
        const buf = await p.screenshot({ type: "png" });
        data = { pngBase64: Buffer.from(buf).toString("base64") };
        break;
      }
      case "eval": {
        const p = await ensurePage();
        data = { result: await p.evaluate(String(params.expression ?? "null")) };
        break;
      }
      default:
        throw new Error(`unknown method ${method}`);
    }
    process.stdout.write(`${JSON.stringify({ type: "result", id, ok: true, data })}\n`);
  } catch (err) {
    process.stdout.write(
      `${JSON.stringify({
        type: "result",
        id,
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      })}\n`,
    );
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  const trimmed = line.trim();
  if (!trimmed) continue;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(`${JSON.stringify({ type: "error", message: "invalid json" })}\n`);
    continue;
  }
  if (msg?.type === "health") {
    const hasPw = await ensurePlaywright();
    process.stdout.write(
      `${JSON.stringify({
        type: "health",
        ok: true,
        playwright: hasPw,
        detail: hasPw ? "playwright-ready" : "playwright-missing",
      })}\n`,
    );
    continue;
  }
  if (msg?.type === "shutdown") {
    try {
      await page?.close();
      await browser?.close();
    } catch {
      // ignore
    }
    process.stdout.write(`${JSON.stringify({ type: "bye" })}\n`);
    process.exit(0);
  }
  if (msg?.type === "rpc") {
    await handleRpc(msg);
    continue;
  }
  process.stdout.write(
    `${JSON.stringify({ type: "error", message: `unknown message ${String(msg?.type ?? "")}` })}\n`,
  );
}
