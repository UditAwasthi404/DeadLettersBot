import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type NativeImage, nativeImage } from "electron";
import type { PetSettings } from "./types";

/** Kitty-theme tray fallback. The product icon is the DeadLetterBot mark. */
const KITTY_TRAY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="13" fill="#b4a7f5"/><path d="M8 13 7 6l7 4 2-4 2 4 7-4-1 8c0 6-3 10-8 10s-8-4-8-11z" fill="#f8f4ff"/><circle cx="13" cy="15" r="1.5" fill="#352e58"/><circle cx="20" cy="15" r="1.5" fill="#352e58"/></svg>';

function fromFile(path: string): NativeImage | null {
  const image = nativeImage.createFromPath(path);
  return image.isEmpty() ? null : image;
}

function kittyFallback(): NativeImage {
  return (
    fromFile(join(__dirname, "../../build/icon.ico")) ??
    nativeImage.createFromDataURL(
      `data:image/svg+xml;base64,${Buffer.from(KITTY_TRAY_SVG).toString("base64")}`,
    )
  );
}

/** Window, dock, and installer icon. The squircle export is the product mark. */
export function createAppIcon(): NativeImage {
  return (
    fromFile(join(__dirname, "../../assets/icons/export/icon.ico")) ??
    fromFile(join(__dirname, "../../build/deadletter/icon.ico")) ??
    kittyFallback()
  );
}

/**
 * Tray image for the active theme.
 * DeadLetterBot and Ultron use the rendered 16px face plus a 32px @2x.
 * Kitty keeps the original companion icon.
 */
export function createTrayIcon(theme: PetSettings["brandTheme"] = "deadletter"): NativeImage {
  if (theme === "glass") {
    const image = nativeImage.createEmpty();
    try {
      const dir = join(__dirname, "../../assets/icons/export");
      image.addRepresentation({
        scaleFactor: 1,
        width: 16,
        height: 16,
        buffer: readFileSync(join(dir, "icon-16.png")),
      });
      image.addRepresentation({
        scaleFactor: 2,
        width: 32,
        height: 32,
        buffer: readFileSync(join(dir, "icon-32.png")),
      });
      if (!image.isEmpty()) return image;
    } catch (error) {
      console.warn("[desktop] glass tray icon unavailable", error);
    }
  }
  if (theme === "deadletter" || theme === "ultron") {
    try {
      const dir = join(__dirname, "../../build", theme);
      const image = nativeImage.createEmpty();
      image.addRepresentation({
        scaleFactor: 1,
        width: 16,
        height: 16,
        buffer: readFileSync(join(dir, "tray-16.png")),
      });
      image.addRepresentation({
        scaleFactor: 2,
        width: 32,
        height: 32,
        buffer: readFileSync(join(dir, "tray-32.png")),
      });
      if (!image.isEmpty()) return image;
    } catch (error) {
      console.warn(`[desktop] ${theme} tray icon unavailable`, error);
    }
  }
  return kittyFallback();
}

/** App icon. Kept so existing call sites keep compiling. */
export function createNimbusKittyIcon(): NativeImage {
  return createAppIcon();
}
