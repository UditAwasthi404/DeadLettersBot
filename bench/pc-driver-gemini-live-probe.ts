#!/usr/bin/env bun
/**
 * Synthetic Gemini Live availability probe.
 * Records status and model only. Never prints credentials or media.
 *
 *   bun bench/pc-driver-gemini-live-probe.ts
 */
import { writeFileSync } from "node:fs";
import { liveCreateBody } from "../packages/inference/src/providers/google-live.ts";

const OUT = "bench/results/pc-driver-gemini-live-probe.json";
const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";

async function main() {
  const started = Date.now();
  if (!key) {
    const report = { recordedAt: new Date().toISOString(), keyPresent: false, status: null, model: null, ms: 0 };
    writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ keyPresent: false, out: OUT }));
    return;
  }
  const response = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify(liveCreateBody({ guideOnly: true })),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let model: string | null = null;
  let idPresent = false;
  try {
    const parsed = JSON.parse(text) as { model?: unknown; id?: unknown };
    model = typeof parsed.model === "string" ? parsed.model : null;
    idPresent = typeof parsed.id === "string" && parsed.id.length > 0;
  } catch {
    model = null;
  }
  const report = {
    recordedAt: new Date().toISOString(),
    keyPresent: true,
    status: response.status,
    model,
    idPresent,
    ms: Date.now() - started,
    guideOnly: true,
    mediaSent: false,
  };
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ keyPresent: true, status: report.status, model, idPresent, ms: report.ms, out: OUT }));
}

await main();
