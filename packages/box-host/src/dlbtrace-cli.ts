#!/usr/bin/env bun
/**
 * Offline verifier for `.dlbtrace.zip` bundles.
 * Usage: bun packages/box-host/src/dlbtrace-cli.ts <bundle.dlbtrace.zip>
 */

import { replayTrace } from "./dlbtrace.ts";

const bundlePath = process.argv[2];
if (!bundlePath) {
  console.error("Usage: replayTrace <bundle.dlbtrace.zip>");
  process.exit(2);
}

const result = await replayTrace(bundlePath, { print: true });
if (!result.ok) {
  for (const error of result.errors) console.error(error);
  process.exit(1);
}
