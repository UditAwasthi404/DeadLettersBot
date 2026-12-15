import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const runner = readFileSync("packages/box-host/src/runner.ts", "utf8");
const required = [
  ["export const DEFAULT_TURN_BUDGET_MS = 900_000", "turn wall clock stays 15 minutes"],
  ["export const DEFAULT_STEP_BUDGET = 50", "step budget stays 50"],
  ["export const ACTION_TIMEOUT_BROWSER_MS = 45_000", "browser actions time out at 45s"],
  ["export const ACTION_TIMEOUT_TOOL_MS = 90_000", "other tools time out at 90s"],
];
for (const [snippet, why] of required) {
  if (!runner.includes(snippet)) {
    console.error(`performance budget: ${why}`);
    process.exit(1);
  }
}

const assets = join("packages", "desktop", "dist", "assets");
let bytes = 0;
for (const name of readdirSync(assets)) {
  if (!name.endsWith(".js")) continue;
  bytes += statSync(join(assets, name)).size;
}
const limit = 2_000_000;
if (bytes > limit) {
  console.error(`performance budget: desktop JS is ${bytes} bytes, limit ${limit}`);
  process.exit(1);
}
console.log(`performance budget ok: desktop JS ${bytes} bytes, limit ${limit}`);
