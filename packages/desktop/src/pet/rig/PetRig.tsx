import type { DragEvent, MouseEvent, PointerEvent, ReactNode } from "react";
import type { BrandThemeId } from "../../design/brand-themes.ts";
import { DeadletterSkin } from "../skins/deadletter.tsx";
import { KittySkin } from "../skins/kitty.tsx";
import { UltronSkin } from "../skins/ultron.tsx";
import type { PetMood, PetSize } from "../types.ts";

const SKINS = {
  kitty: KittySkin,
  deadletter: DeadletterSkin,
  ultron: UltronSkin,
  glass: DeadletterSkin,
} as const;

export function PetRig({
  mood,
  size,
  queuedCount,
  skin,
  dragging = false,
  onActivate,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  onMouseMove,
  onDropFiles,
}: {
  mood: PetMood;
  size: PetSize;
  queuedCount: number;
  skin: BrandThemeId;
  /** True while the pet window is being carried. Swaps rendered skins to the drag pose. */
  dragging?: boolean;
  onActivate: () => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onMouseMove: (event: MouseEvent<HTMLButtonElement>) => void;
  onDropFiles: (files: FileList) => void;
}) {
  const Skin = SKINS[skin] ?? KittySkin;
  const viewBox = size === "S" ? "-10 -10 200 200" : size === "L" ? "10 10 160 160" : "0 0 180 180";
  return (
    <button
      type="button"
      className="nimbus-kitty-button"
      aria-label="Open companion input"
      onClick={onActivate}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
      onPointerLeave={onPointerLeave}
      onMouseMove={onMouseMove}
      onDragOver={(event: DragEvent<HTMLButtonElement>) => event.preventDefault()}
      onDrop={(event: DragEvent<HTMLButtonElement>) => {
        event.preventDefault();
        event.stopPropagation();
        onDropFiles(event.dataTransfer.files);
      }}
    >
      <svg
        className={`nimbus-kitty nimbus-kitty--${mood} nimbus-kitty--${size.toLowerCase()} pet-skin-${skin}`}
        viewBox={viewBox}
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <Skin mood={mood} queuedCount={queuedCount} dragging={dragging} />
      </svg>
    </button>
  );
}

export function SkinFrame({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
