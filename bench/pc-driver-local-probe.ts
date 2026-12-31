#!/usr/bin/env bun
/**
 * Measure optional local-model probe cost while Ollama is offline.
 * Does not start a model and does not touch the desktop.
 */
import { LocalHostExecutor, resetLocalHostCircuit } from "../packages/box-host/src/local-host-executor.ts";

resetLocalHostCircuit();
const config = {
  model: process.env.AGENTOS_LOCAL_HOST_MODEL || "qwen3:4b-instruct",
  baseUrl: "http://127.0.0.1:11434",
  timeoutMs: 1500,
  contextTokens: 256,
};

async function once(): Promise<number> {
  const started = performance.now();
  const executor = new LocalHostExecutor(config, "open notepad");
  executor.prewarm();
  await new Promise((resolve) => setTimeout(resolve, 1800));
  return Math.round(performance.now() - started);
}

const firstMs = await once();
const secondStarted = performance.now();
const second = new LocalHostExecutor(config, "open notepad");
second.prewarm();
await new Promise((resolve) => setTimeout(resolve, 50));
const secondMs = Math.round(performance.now() - secondStarted);
const report = {
  recordedAt: new Date().toISOString(),
  endpoint: config.baseUrl,
  model: config.model,
  hostReachable: false,
  firstProbeWaitMs: firstMs,
  secondProbeWaitMs: secondMs,
  note: "Waits include the measurement sleep. The second prewarm should return immediately while the circuit is open.",
};
await Bun.write("bench/results/pc-driver-local-probe.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report));
