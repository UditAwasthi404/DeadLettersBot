import { useId } from "react";
import type { BrandThemeId } from "../design/brand-themes.ts";

export function BrandMark({
  theme = "deadletter",
  size = 28,
}: {
  theme?: BrandThemeId;
  size?: number;
}) {
  const lensId = `glass-lens-${useId().replace(/:/g, "")}`;
  if (theme === "kitty") {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="13" fill="#b4a7f5" />
        <path d="M8 13 7 6l7 4 2-4 2 4 7-4-1 8c0 6-3 10-8 10s-8-4-8-11z" fill="#f8f4ff" />
      </svg>
    );
  }
  if (theme === "ultron") {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <path d="M16 3 28 10v12L16 29 4 22V10z" fill="#2a2d33" stroke="#ff1f3d" />
        <path d="M10 14h12l-2 6H12z" fill="#ff1f3d" />
      </svg>
    );
  }
  if (theme === "glass") {
    return (
      <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
        <defs>
          <linearGradient id={lensId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#dcebff" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#7eb6ff" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#3a5f9a" stopOpacity="0.35" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="12" fill={`url(#${lensId})`} stroke="#eef6ff" strokeOpacity="0.7" />
        <path
          d="M9.5 12.5c2.2-3.4 6.2-4.6 9.8-3.2"
          fill="none"
          stroke="#fff"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.85"
        />
        <circle cx="12.5" cy="20.5" r="1.4" fill="#fff" opacity="0.55" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 10h20l-2 14H8z" fill="#eef1f8" stroke="#1b2233" />
      <path d="M6 10 16 18 26 10" fill="none" stroke="#7c9cff" />
      <circle cx="16" cy="16" r="2.2" fill="#ff6b6b" />
    </svg>
  );
}
