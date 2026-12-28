#!/usr/bin/env bun
/** CLI wrapper around replayTrace(bundlePath). */

import { replayTrace } from "../packages/box-host/src/dlbtrace.ts";

const bundlePath = process.argv[2];
if (!bundlePath) {
  console.error("Usage: bun bench/replay-trace.ts <bundle.dlbtrace.zip>");
  process.exit(2);
}

const result = await replayTrace(bundlePath, { print: true });
if (!result.ok) {
  for (const error of result.errors) console.error(error);
  process.exit(1);
}
