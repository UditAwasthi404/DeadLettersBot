import { nativeWindowTokens } from "./design/tokens";

/** OS window material. On macOS, `mica` means vibrancy on and `opaque` means off. */
export type WindowMaterial = "mica" | "acrylic" | "opaque";

export type GlassPlatform = "win" | "mac" | "linux";

export type GlassChrome = {
  platform: GlassPlatform;
  material: WindowMaterial;
  glass: "on" | "off";
  titlebar: "overlay" | "inset" | "custom";
  symbolColor: string;
  backgroundColor: string;
  backgroundMaterial: "mica" | "acrylic" | "none";
  vibrancy: "sidebar" | "under-window" | null;
  visualEffectState: "followWindow" | null;
};

/** Windows 11 22H2. Mica and Acrylic are unreliable before this build. */
export const WINDOWS_11_22H2_BUILD = 22621;

export function windowsBuild(release: string): number {
  const build = Number(release.split(".")[2]);
  return Number.isFinite(build) ? build : 0;
}

export function platformId(platform: string): GlassPlatform {
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "win";
  return "linux";
}

export function supportsNativeMaterial(platform: string, release: string): boolean {
  if (platform === "darwin") return true;
  if (platform === "win32") return windowsBuild(release) >= WINDOWS_11_22H2_BUILD;
  return false;
}

export function parseWindowMaterial(value: unknown): WindowMaterial | null {
  if (value === "mica" || value === "acrylic" || value === "opaque") return value;
  return null;
}

export function resolveWindowChrome(input: {
  platform: string;
  release: string;
  requested: WindowMaterial;
  reducedTransparency: boolean;
  theme: "light" | "dark";
}): GlassChrome {
  const id = platformId(input.platform);
  const theme = input.theme === "light" ? "light" : "dark";
  const symbolColor =
    theme === "light" ? nativeWindowTokens.color.light.text : nativeWindowTokens.color.dark.text;
  const opaqueColor = nativeWindowTokens.color[theme].app;
  const supported = supportsNativeMaterial(input.platform, input.release);
  const forceOpaque =
    input.reducedTransparency || !supported || input.requested === "opaque" || id === "linux";

  if (id === "mac") {
    const on = !forceOpaque;
    return {
      platform: "mac",
      material: on ? "mica" : "opaque",
      glass: on ? "on" : "off",
      titlebar: "inset",
      symbolColor,
      backgroundColor: on ? "#00000000" : opaqueColor,
      backgroundMaterial: "none",
      vibrancy: on ? (input.requested === "acrylic" ? "under-window" : "sidebar") : null,
      visualEffectState: on ? "followWindow" : null,
    };
  }

  if (id === "win") {
    const native = forceOpaque ? "none" : input.requested === "acrylic" ? "acrylic" : "mica";
    const on = native !== "none";
    return {
      platform: "win",
      material: on ? native : "opaque",
      glass: on ? "on" : "off",
      titlebar: "overlay",
      symbolColor,
      backgroundColor: on ? "#00000000" : opaqueColor,
      backgroundMaterial: native,
      vibrancy: null,
      visualEffectState: null,
    };
  }

  return {
    platform: "linux",
    material: "opaque",
    glass: "off",
    titlebar: "custom",
    symbolColor,
    backgroundColor: opaqueColor,
    backgroundMaterial: "none",
    vibrancy: null,
    visualEffectState: null,
  };
}
