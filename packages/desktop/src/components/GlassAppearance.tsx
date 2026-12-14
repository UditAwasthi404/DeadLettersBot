import { useState } from "react";
import type { WindowMaterial } from "../window-material.ts";

type Intensity = "subtle" | "standard" | "strong";

function readIntensity(): Intensity {
  const value = document.documentElement.dataset.glassIntensity;
  if (value === "subtle" || value === "strong") return value;
  return "standard";
}

export function GlassAppearance() {
  const platform = document.documentElement.dataset.platform ?? "";
  const [material, setMaterial] = useState<WindowMaterial>(
    document.documentElement.dataset.windowMaterial === "acrylic" ||
      document.documentElement.dataset.windowMaterial === "opaque"
      ? document.documentElement.dataset.windowMaterial
      : "mica",
  );
  const [intensity, setIntensity] = useState<Intensity>(readIntensity);
  const [tint, setTint] = useState(document.documentElement.dataset.glassTint !== "off");

  const materials: Array<{ id: WindowMaterial; label: string }> =
    platform === "mac"
      ? [
          { id: "mica", label: "Vibrancy" },
          { id: "opaque", label: "Opaque" },
        ]
      : platform === "linux"
        ? [{ id: "opaque", label: "Opaque" }]
        : [
            { id: "mica", label: "Mica" },
            { id: "acrylic", label: "Acrylic" },
            { id: "opaque", label: "Opaque" },
          ];

  const chooseMaterial = (next: WindowMaterial) => {
    setMaterial(next);
    const apply = (glass: "on" | "off", resolved: WindowMaterial) => {
      document.documentElement.dataset.glass = glass;
      document.documentElement.dataset.windowMaterial = resolved;
      try {
        localStorage.setItem("agentos:glass", glass);
      } catch {
        // ignore
      }
    };
    const bridge = window.agentOS?.window;
    if (!bridge) {
      apply(next === "opaque" ? "off" : "on", next);
      return;
    }
    void bridge.setMaterial(next).then((chrome) => {
      apply(chrome.glass, chrome.material);
      document.documentElement.dataset.titlebar = chrome.titlebar;
      document.documentElement.dataset.platform = chrome.platform;
    });
  };

  const chooseIntensity = (next: Intensity) => {
    setIntensity(next);
    document.documentElement.dataset.glassIntensity = next;
    try {
      localStorage.setItem("agentos:glass-intensity", next);
    } catch {
      // ignore
    }
  };

  const chooseTint = (next: boolean) => {
    setTint(next);
    document.documentElement.dataset.glassTint = next ? "on" : "off";
    try {
      localStorage.setItem("agentos:glass-tint", next ? "on" : "off");
    } catch {
      // ignore
    }
  };

  return (
    <div className="glass-settings">
      <p className="settings-copy">
        {platform === "linux"
          ? "Linux keeps an opaque window. A transparent window depends on the compositor and cannot be switched live."
          : platform === "mac"
            ? "Vibrancy uses the system sidebar material. It switches without a restart."
            : "Mica tints with the wallpaper. Acrylic blurs what is behind the window. Both switch without a restart."}
      </p>
      <div className="theme-toggle-track" role="group" aria-label="Window material">
        {materials.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`theme-toggle-option${material === item.id ? " is-active" : ""}`}
            aria-pressed={material === item.id}
            onClick={() => chooseMaterial(item.id)}
          >
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="theme-toggle-track" role="group" aria-label="Glass intensity">
        {(["subtle", "standard", "strong"] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`theme-toggle-option${intensity === item ? " is-active" : ""}`}
            aria-pressed={intensity === item}
            onClick={() => chooseIntensity(item)}
          >
            <span>{item[0]?.toUpperCase()}{item.slice(1)}</span>
          </button>
        ))}
      </div>
      <label className="skill-approval-toggle">
        <input type="checkbox" checked={tint} onChange={(event) => chooseTint(event.target.checked)} />
        Accent tint on glass
      </label>
      <div className="glass-preview glass--thick glass-pill" aria-hidden="true">
        <strong>Library</strong>
        <span>Glass preview</span>
      </div>
    </div>
  );
}
