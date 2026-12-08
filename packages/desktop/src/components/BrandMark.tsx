import deadletterMark from "../assets/brand/deadletter-mark.png";
import ultronMark from "../assets/brand/ultron-mark.png";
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
  const src = theme === "ultron" ? ultronMark : deadletterMark;
  return (
    <img
      className={`brand-mark brand-mark--${theme}`}
      src={src}
      alt=""
      width={size}
      height={size}
      draggable={false}
    />
  );
}
