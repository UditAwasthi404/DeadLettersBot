import { describe, expect, it } from "vitest";
import {
  parseWindowMaterial,
  platformId,
  resolveWindowChrome,
  supportsNativeMaterial,
  windowsBuild,
} from "./window-material.ts";

describe("window material", () => {
  it("reads the Windows build and gates Mica on 22H2", () => {
    expect(windowsBuild("10.0.22631")).toBe(22631);
    expect(supportsNativeMaterial("win32", "10.0.22631")).toBe(true);
    expect(supportsNativeMaterial("win32", "10.0.19045")).toBe(false);
    expect(supportsNativeMaterial("darwin", "24.0.0")).toBe(true);
    expect(supportsNativeMaterial("linux", "6.8.0")).toBe(false);
    expect(platformId("win32")).toBe("win");
    expect(platformId("darwin")).toBe("mac");
  });

  it("uses Mica and a clear window color on Windows 11", () => {
    const chrome = resolveWindowChrome({
      platform: "win32",
      release: "10.0.26200",
      requested: "mica",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(chrome.backgroundMaterial).toBe("mica");
    expect(chrome.backgroundColor).toBe("#00000000");
    expect(chrome.glass).toBe("on");
    expect(chrome.titlebar).toBe("overlay");
  });

  it("falls back to an opaque themed window on Windows 10 and reduced transparency", () => {
    const old = resolveWindowChrome({
      platform: "win32",
      release: "10.0.19045",
      requested: "acrylic",
      reducedTransparency: false,
      theme: "light",
    });
    expect(old.material).toBe("opaque");
    expect(old.backgroundMaterial).toBe("none");
    expect(old.backgroundColor).not.toBe("#00000000");
    expect(old.glass).toBe("off");

    const reduced = resolveWindowChrome({
      platform: "win32",
      release: "10.0.26200",
      requested: "mica",
      reducedTransparency: true,
      theme: "dark",
    });
    expect(reduced.glass).toBe("off");
    expect(reduced.backgroundColor).not.toBe("#00000000");
  });

  it("maps macOS to sidebar vibrancy and Linux to opaque", () => {
    const mac = resolveWindowChrome({
      platform: "darwin",
      release: "25.0.0",
      requested: "mica",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(mac.vibrancy).toBe("sidebar");
    expect(mac.titlebar).toBe("inset");
    expect(mac.glass).toBe("on");

    const linux = resolveWindowChrome({
      platform: "linux",
      release: "6.8.0",
      requested: "mica",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(linux.material).toBe("opaque");
    expect(linux.glass).toBe("off");
    expect(linux.titlebar).toBe("custom");
  });

  it("rejects unknown material names", () => {
    expect(parseWindowMaterial("mica")).toBe("mica");
    expect(parseWindowMaterial("tabbed")).toBeNull();
  });
});
