#!/usr/bin/env node
/**
 * Build a Tauri installer and optionally Authenticode-sign it.
 *
 * Env:
 *   AGENTOS_CODESIGN_CERT_FILE  — path to .pfx (optional)
 *   AGENTOS_CODESIGN_CERT_PASS  — certificate password (optional)
 *   AGENTOS_SKIP_SIGN=1         — package without signing
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const manifest = join(root, "apps/agentos-tauri/src-tauri/Cargo.toml");

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: "inherit", cwd: root, shell: true, ...opts });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run("cargo", ["tauri", "build", "--manifest-path", manifest]);

const cert = process.env.AGENTOS_CODESIGN_CERT_FILE;
const pass = process.env.AGENTOS_CODESIGN_CERT_PASS ?? "";
const skip = process.env.AGENTOS_SKIP_SIGN === "1" || !cert;

if (skip) {
  console.log(
    "Signing skipped. Set AGENTOS_CODESIGN_CERT_FILE (+ optional AGENTOS_CODESIGN_CERT_PASS) for a signed installer.",
  );
  process.exit(0);
}

if (!existsSync(cert)) {
  console.error(`Certificate not found: ${cert}`);
  process.exit(1);
}

const bundleDir = join(root, "apps/agentos-tauri/src-tauri/target/release/bundle");
const candidates = [];
function walk(dir) {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name.endsWith(".exe") || name.endsWith(".msi") || name.endsWith(".nsis.zip")) candidates.push(p);
    try {
      if (statSync(p).isDirectory()) walk(p);
    } catch {
      // ignore
    }
  }
}
walk(bundleDir);

if (candidates.length === 0) {
  console.error(`No bundled artifacts under ${bundleDir}`);
  process.exit(1);
}

for (const artifact of candidates) {
  console.log(`Signing ${artifact}`);
  run("signtool", [
    "sign",
    "/fd",
    "SHA256",
    "/f",
    cert,
    ...(pass ? ["/p", pass] : []),
    "/tr",
    "http://timestamp.digicert.com",
    "/td",
    "SHA256",
    artifact,
  ]);
}

console.log("Signed installer ready.");
