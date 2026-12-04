import * as React from "react";
import { subscribeActivityPulse } from "./activity-pulse.ts";
import { generateContourPaths } from "./contour-gen.ts";

function contourSkinActive(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.uiTheme === "contour";
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

export type ContourFieldProps = {
  className?: string;
  /** Visual density preset. */
  variant?: "backdrop" | "card" | "frame";
  seed?: number;
  accent?: "lavender" | "aqua" | "lime" | "olive" | "coral";
  /** Stronger drift when the agent is actively working. */
  animated?: boolean;
  ariaHidden?: boolean;
  /** Render even when the Contour skin is off (Settings previews). */
  force?: boolean;
};

const ACCENT_VAR: Record<NonNullable<ContourFieldProps["accent"]>, string> = {
  lavender: "var(--contour-lavender, #b9a7f5)",
  aqua: "var(--contour-aqua, #6fd6d0)",
  lime: "var(--contour-lime, #c8f169)",
  olive: "var(--contour-olive, #8a9a5b)",
  coral: "var(--contour-coral, #ff6f59)",
};

const PRESET = {
  backdrop: { levels: 10, opacity: 0.14, stroke: 1.1, cols: 40, rows: 28 },
  card: { levels: 8, opacity: 0.2, stroke: 1.25, cols: 28, rows: 16 },
  frame: { levels: 7, opacity: 0.22, stroke: 1.4, cols: 36, rows: 22 },
} as const;

export function ContourField({
  className = "",
  variant = "backdrop",
  seed = 2026,
  accent = "lavender",
  animated = true,
  ariaHidden = true,
  force = false,
}: ContourFieldProps) {
  const [active, setActive] = React.useState(() => force || contourSkinActive());
  const [pulse, setPulse] = React.useState(0);
  const [reduceMotion, setReduceMotion] = React.useState(prefersReducedMotion);

  React.useEffect(() => {
    if (force) {
      setActive(true);
      return;
    }
    const sync = () => setActive(contourSkinActive());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-ui-theme"],
    });
    return () => observer.disconnect();
  }, [force]);

  React.useEffect(() => {
    if (!animated || !active) return;
    return subscribeActivityPulse((next) => setPulse(next.intensity));
  }, [animated, active]);

  React.useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!media) return;
    const onChange = () => setReduceMotion(media.matches === true);
    onChange();
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);

  const preset = PRESET[variant];
  const paths = React.useMemo(
    () =>
      generateContourPaths({
        width: 1200,
        height: 800,
        cols: preset.cols,
        rows: preset.rows,
        levels: preset.levels,
        seed: seed + variant.length * 17,
      }),
    [preset.cols, preset.levels, preset.rows, seed, variant],
  );

  if (!active) return null;

  const motionOn = animated && !reduceMotion && pulse > 0.02;
  const style = {
    "--contour-pulse": String(pulse),
    "--contour-speed": String(Math.max(0.35, 1.15 - pulse * 0.7)),
  } as React.CSSProperties;

  return (
    <svg
      className={`contour-field contour-field--${variant}${motionOn ? " is-animated is-pulsing" : ""}${className ? ` ${className}` : ""}`}
      viewBox="0 0 1200 800"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden={ariaHidden}
      focusable="false"
      style={style}
    >
      <g
        className="contour-field-drift"
        fill="none"
        stroke={ACCENT_VAR[accent]}
        strokeWidth={preset.stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={preset.opacity}
        style={{ pointerEvents: "none" }}
      >
        {paths.map((path, index) => (
          <path
            key={`${path.level}-${index}`}
            d={path.d}
            className="contour-field-line"
            style={{ animationDelay: `${(index % 8) * 0.35}s`, pointerEvents: "none" }}
            opacity={0.55 + (path.level / Math.max(1, preset.levels)) * 0.45}
          />
        ))}
      </g>
    </svg>
  );
}

/** Soft film grain — CSS/SVG only, no bitmap assets. */
export function ContourGrain({ className = "" }: { className?: string }) {
  const [active, setActive] = React.useState(contourSkinActive);
  React.useEffect(() => {
    const sync = () => setActive(contourSkinActive());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-ui-theme"],
    });
    return () => observer.disconnect();
  }, []);
  if (!active) return null;
  return (
    <div className={`contour-grain${className ? ` ${className}` : ""}`} aria-hidden="true">
      <svg className="contour-grain-svg" preserveAspectRatio="none" aria-hidden="true">
        <filter id="contour-grain-filter" x="0%" y="0%" width="100%" height="100%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.9"
            numOctaves="3"
            stitchTiles="stitch"
            result="noise"
          />
          <feColorMatrix
            in="noise"
            type="matrix"
            values="0 0 0 0 0.92  0 0 0 0 0.88  0 0 0 0 0.8  0 0 0 0.55 0"
          />
        </filter>
        <rect width="100%" height="100%" filter="url(#contour-grain-filter)" />
      </svg>
    </div>
  );
}
