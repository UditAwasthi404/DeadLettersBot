import letterAirmail from "../assets/deadletter/marks/letter-airmail.webp";
/**
 * Rendered companion marks for the DeadLetterBot (default) and Ultron themes.
 * Drop-in for CompanionMark: render with SVG <image> inside the existing 32x32 viewBox
 * so sizing/classes stay the same. Files live in src/assets/<theme>/marks/<id>.webp (256px, circle-cut).
 */
import letterClassic from "../assets/deadletter/marks/letter-classic.webp";
import letterSealed from "../assets/deadletter/marks/letter-sealed.webp";
import letterSignal from "../assets/deadletter/marks/letter-signal.webp";
import letterSmile from "../assets/deadletter/marks/letter-smile.webp";
import letterWink from "../assets/deadletter/marks/letter-wink.webp";
import sentinelCat from "../assets/ultron/marks/sentinel-cat.webp";
import sentinelClassic from "../assets/ultron/marks/sentinel-classic.webp";
import sentinelCracked from "../assets/ultron/marks/sentinel-cracked.webp";
import sentinelGlare from "../assets/ultron/marks/sentinel-glare.webp";
import sentinelScan from "../assets/ultron/marks/sentinel-scan.webp";
import sentinelSigil from "../assets/ultron/marks/sentinel-sigil.webp";

export const RENDERED_MARKS = {
  "letter-classic": letterClassic,
  "letter-wink": letterWink,
  "letter-sealed": letterSealed,
  "letter-smile": letterSmile,
  "letter-airmail": letterAirmail,
  "letter-signal": letterSignal,
  "sentinel-classic": sentinelClassic,
  "sentinel-glare": sentinelGlare,
  "sentinel-scan": sentinelScan,
  "sentinel-sigil": sentinelSigil,
  "sentinel-cracked": sentinelCracked,
  "sentinel-cat": sentinelCat,
} as const;

export type RenderedMarkId = keyof typeof RENDERED_MARKS;

export function isRenderedMark(id: string): id is RenderedMarkId {
  return id in RENDERED_MARKS;
}

/** Same 32x32 box as CompanionMark; a hairline ring keeps the circle crisp on any surface. */
export function RenderedMark({
  id,
  size = 32,
  title,
  className,
}: {
  id: RenderedMarkId;
  size?: number;
  title?: string;
  className?: string;
}) {
  const ultron = id.startsWith("sentinel-");
  const classes = ["companion-mark", "companion-mark--rendered", `companion-mark--${id}`, className]
    .filter(Boolean)
    .join(" ");
  return (
    <svg
      className={classes}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
    >
      {title && <title>{title}</title>}
      <image href={RENDERED_MARKS[id]} x="0" y="0" width="32" height="32" />
      <circle
        cx="16"
        cy="16"
        r="15.5"
        fill="none"
        stroke={ultron ? "rgba(255,31,61,.45)" : "rgba(157,181,255,.35)"}
        strokeWidth="1"
      />
    </svg>
  );
}
