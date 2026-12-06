#!/usr/bin/env node
/**
 * Minimal Node sidecar hello/health process for Phase 1 packaging work.
 * Speaks one JSON object per line on stdout; reads JSON lines on stdin.
 */
import { createInterface } from "node:readline";

const hello = {
  type: "hello",
  protocolMajor: 1,
  protocolMinor: 0,
  capabilities: ["browser", "computer", "health"],
  sidecarVersion: "0.1.0",
};

process.stdout.write(`${JSON.stringify(hello)}\n`);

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
    process.stdout.write(
      `${JSON.stringify({ type: "health", ok: true, playwright: false, detail: "hello-only scaffold" })}\n`,
    );
    continue;
  }
  if (msg?.type === "shutdown") {
    process.stdout.write(`${JSON.stringify({ type: "bye" })}\n`);
    process.exit(0);
  }
  process.stdout.write(
    `${JSON.stringify({ type: "error", message: `unknown message ${String(msg?.type ?? "")}` })}\n`,
  );
}
