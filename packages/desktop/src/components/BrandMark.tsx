import type { BrandThemeId } from "../design/brand-themes.ts";

export function BrandMark({
  theme = "deadletter",
  size = 28,
}: {
  theme?: BrandThemeId;
  size?: number;
}) {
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
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 10h20l-2 14H8z" fill="#eef1f8" stroke="#1b2233" />
      <path d="M6 10 16 18 26 10" fill="none" stroke="#7c9cff" />
      <circle cx="16" cy="16" r="2.2" fill="#ff6b6b" />
    </svg>
  );
}
