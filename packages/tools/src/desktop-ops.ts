import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";

const LAUNCH_ALLOW = new Set(["true", "xdg-open", "gio"]);

/** Keep a relative path inside a sandbox root. */
export function resolveInSandbox(root: string, input: string): string | null {
  if (!input.trim() || input.includes("\0") || input.split(/[/\\]/).includes("..")) return null;
  const base = resolve(root);
  const resolved = resolve(base, input);
  if (resolved !== base && !resolved.startsWith(`${base}${sep}`)) return null;
  return resolved;
}

export function writeSandboxFile(root: string, relative: string, content: string): string | null {
  const path = resolveInSandbox(root, relative);
  if (!path) return null;
  mkdirSync(resolve(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}

export function listSandbox(root: string, relative = "."): string[] | null {
  const path = resolveInSandbox(root, relative);
  if (!path) return null;
  return readdirSync(path);
}

export function launchApp(command: string): Promise<{ ok: boolean; error?: string }> {
  const bin = command.trim().split(/\s+/)[0] ?? "";
  if (!LAUNCH_ALLOW.has(bin)) {
    return Promise.resolve({ ok: false, error: "app is not on the launch allowlist" });
  }
  return new Promise((done) => {
    const child = spawn(bin, command.trim().split(/\s+/).slice(1), { stdio: "ignore" });
    child.on("error", (err) => done({ ok: false, error: err.message }));
    child.on("exit", (code) => done(code === 0 ? { ok: true } : { ok: false, error: `exit ${code}` }));
  });
}
