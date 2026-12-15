import { nativeWindowTokens } from "./design/tokens";

/** OS window material. `mica` is accepted from older settings and treated as acrylic on Windows. */
export type WindowMaterial = "mica" | "acrylic" | "opaque" | "transparent";

export type GlassPlatform = "win" | "mac" | "linux";

export type GlassChrome = {
  platform: GlassPlatform;
  material: WindowMaterial;
  glass: "on" | "off";
  titlebar: "overlay" | "inset" | "custom";
  symbolColor: string;
  backgroundColor: string;
  backgroundMaterial: "acrylic" | "none";
  transparent: boolean;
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
  if (value === "mica" || value === "acrylic" || value === "opaque" || value === "transparent")
    return value;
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
  const seeThrough = (transparent: boolean): GlassChrome => ({
    platform: id,
    material: "transparent",
    glass: "on",
    titlebar: "custom",
    symbolColor,
    backgroundColor: "#00000000",
    backgroundMaterial: "none",
    transparent,
    vibrancy: null,
    visualEffectState: null,
  });

  if (input.requested === "transparent") return seeThrough(true);

  if (input.reducedTransparency || input.requested === "opaque") {
    return {
      platform: id,
      material: "opaque",
      glass: "off",
      titlebar: id === "mac" ? "inset" : id === "win" ? "overlay" : "custom",
      symbolColor,
      backgroundColor: opaqueColor,
      backgroundMaterial: "none",
      transparent: false,
      vibrancy: null,
      visualEffectState: null,
    };
  }

  if (id === "mac") {
    return {
      platform: "mac",
      material: "acrylic",
      glass: "on",
      titlebar: "inset",
      symbolColor,
      backgroundColor: "#00000000",
      backgroundMaterial: "none",
      transparent: false,
      vibrancy: "sidebar",
      visualEffectState: "followWindow",
    };
  }

  if (id === "win") {
    if (!supported) return seeThrough(true);
    return {
      platform: "win",
      material: "acrylic",
      glass: "on",
      titlebar: "overlay",
      symbolColor,
      backgroundColor: "#00000000",
      backgroundMaterial: "acrylic",
      transparent: false,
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
    transparent: false,
    vibrancy: null,
    visualEffectState: null,
  };
}
