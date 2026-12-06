import { join } from "node:path";
import { type NativeImage, nativeImage } from "electron";

/** Same mark used by the Nimbus Kitty tray companion. */
export const NIMBUS_KITTY_TRAY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect x="2" y="2" width="28" height="28" rx="13" fill="#b4a7f5"/><path d="M8 13 7 6l7 4 2-4 2 4 7-4-1 8c0 6-3 10-8 10s-8-4-8-11z" fill="#f8f4ff"/><circle cx="13" cy="15" r="1.5" fill="#352e58"/><circle cx="20" cy="15" r="1.5" fill="#352e58"/></svg>';

export function createNimbusKittyIcon(): NativeImage {
  const packagedIcon = nativeImage.createFromPath(join(__dirname, "../../build/icon.ico"));
  if (!packagedIcon.isEmpty()) return packagedIcon;
  return nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(NIMBUS_KITTY_TRAY_SVG).toString("base64")}`,
  );
}
