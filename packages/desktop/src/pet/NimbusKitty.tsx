import type { MouseEvent, PointerEvent } from "react";
import type { BrandThemeId } from "../design/brand-themes.ts";
import { PetRig } from "./rig/PetRig.tsx";
import type { PetMood, PetSize } from "./types.ts";

export type KittyMood = PetMood;

interface NimbusKittyProps {
  mood: KittyMood;
  size: PetSize;
  queuedCount: number;
  skin?: BrandThemeId;
  dragging?: boolean;
  onActivate: () => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onMouseMove: (event: MouseEvent<HTMLButtonElement>) => void;
  onDropFiles: (files: FileList) => void;
}

/** Companion button. Drawing lives in a theme skin so every state stays animated. */
export function NimbusKitty(props: NimbusKittyProps) {
  return <PetRig {...props} skin={props.skin ?? "deadletter"} />;
}
