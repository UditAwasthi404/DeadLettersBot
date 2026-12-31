import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, ipcMain, session, type WebContents } from "electron";

/** Separate session so the main window's zoom never reaches the companion windows. */
export const COMPANION_PARTITION = "persist:agentos-companion";
export const COMPANION_ARG = "--agentos-companion";

const KEYS = [
  "agentos:theme",
  "agentos:brand-theme",
  "agentos:palette",
  "agentos:palette-monochrome-migrated",
  "agentos:kitty-color",
  "agentos:companion-mark",
  "agentos:special-edition-snapshot",
  "agentos:night-mail",
];

type Snapshot = Record<string, string>;

let snapshot: Snapshot | null = null;

const snapshotPath = () => join(app.getPath("userData"), "companion-appearance.json");

function sanitize(value: unknown): Snapshot {
  const source = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const next: Snapshot = {};
  for (const key of KEYS) {
    const entry = source[key];
    if (typeof entry === "string" && entry.length <= 4096) next[key] = entry;
  }
  return next;
}

function current(): Snapshot {
  if (snapshot) return snapshot;
  try {
    snapshot = sanitize(JSON.parse(readFileSync(snapshotPath(), "utf8")));
  } catch {
    snapshot = {};
  }
  return snapshot;
}

function isCompanion(contents: WebContents): boolean {
  return contents.session === session.fromPartition(COMPANION_PARTITION);
}

export function installCompanionSession(isMain: (contents: WebContents) => boolean): void {
  ipcMain.on("companion:read-appearance", (event) => {
    event.returnValue = isCompanion(event.sender) ? { keys: KEYS, values: current() } : null;
  });
  ipcMain.on("companion:write-appearance", (event, value: unknown) => {
    if (!isMain(event.sender)) return;
    snapshot = sanitize(value);
    try {
      writeFileSync(snapshotPath(), JSON.stringify(snapshot));
    } catch (error) {
      console.warn("[desktop] could not save companion appearance", error);
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && isCompanion(win.webContents)) {
        win.webContents.send("companion:appearance", { keys: KEYS, values: snapshot });
      }
    }
  });
}
