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

  it("uses Acrylic and a clear window color on Windows 11, including a stored Mica preference", () => {
    const chrome = resolveWindowChrome({
      platform: "win32",
      release: "10.0.26200",
      requested: "mica",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(chrome.backgroundMaterial).toBe("acrylic");
    expect(chrome.material).toBe("acrylic");
    expect(chrome.transparent).toBe(false);
    expect(chrome.backgroundColor).toBe("#00000000");
    expect(chrome.glass).toBe("on");
    expect(chrome.titlebar).toBe("overlay");
  });

  it("uses a frameless clear window when Acrylic is unavailable or explicitly requested", () => {
    const old = resolveWindowChrome({
      platform: "win32",
      release: "10.0.19045",
      requested: "acrylic",
      reducedTransparency: false,
      theme: "light",
    });
    expect(old.material).toBe("transparent");
    expect(old.transparent).toBe(true);
    expect(old.backgroundColor).toBe("#00000000");
    expect(old.titlebar).toBe("custom");

    const chosen = resolveWindowChrome({
      platform: "win32",
      release: "10.0.26200",
      requested: "transparent",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(chosen.material).toBe("transparent");
    expect(chosen.transparent).toBe(true);

    const reduced = resolveWindowChrome({
      platform: "win32",
      release: "10.0.26200",
      requested: "opaque",
      reducedTransparency: false,
      theme: "dark",
    });
    expect(reduced.glass).toBe("off");
    expect(reduced.backgroundColor).not.toBe("#00000000");
    expect(reduced.transparent).toBe(false);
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
    expect(parseWindowMaterial("transparent")).toBe("transparent");
    expect(parseWindowMaterial("tabbed")).toBeNull();
  });
});
