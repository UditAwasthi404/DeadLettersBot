import { useKittyColor } from "./kitty-color.ts";
import { KittyPortrait } from "./KittyPortrait.tsx";
import type { PetMood } from "./types.ts";
import "./kitty-motion.css";

/** Decorative only. The host keeps its hit area, label and drag behavior. */
export function LiveKitty({ mood, size, fur }: { mood: PetMood; size: number; fur?: string }) {
  const color = useKittyColor();
  return (
    <svg
      className={`live-kitty nimbus-kitty--${mood}`}
      aria-hidden="true"
      focusable="false"
      style={{ "--kitty-coat": fur ?? color } as import("react").CSSProperties}
      width={size}
      height={size}
      viewBox="8 0 164 164"
    >
      <g className="kitty-pose">
        <KittyPortrait mood={mood} />
      </g>
    </svg>
  );
}
