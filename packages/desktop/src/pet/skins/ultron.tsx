import blink from "../../assets/ultron/pet/blink.webp";
import done from "../../assets/ultron/pet/done.webp";
import drag from "../../assets/ultron/pet/drag.webp";
import error from "../../assets/ultron/pet/error.webp";
import idle from "../../assets/ultron/pet/idle.webp";
import sleep from "../../assets/ultron/pet/sleep.webp";
import thinking from "../../assets/ultron/pet/thinking.webp";
import working from "../../assets/ultron/pet/working.webp";
import type { PetMood } from "../types.ts";
import { RenderedSkin, type RenderedSkinSpec } from "./RenderedSkin.tsx";

export const ULTRON_SKIN: RenderedSkinSpec = {
  id: "ultron",
  poses: { idle, blink, thinking, working, done, error, sleep, drag },
  eyes: [62.2, 85.3, 110.5, 85.3],
  eyeRadius: 12,
  glow: "#FF1F3D",
  accent: "#FF1F3D",
  moodPose: {
    idle: "idle",
    hover: "idle",
    listening: "idle",
    thinking: "thinking",
    working: "working",
    success: "done",
    attention: "idle",
    error: "error",
    sleeping: "sleep",
  },
};

export function UltronSkin({
  mood,
  queuedCount,
  dragging,
}: { mood: PetMood; queuedCount: number; dragging?: boolean }) {
  return (
    <RenderedSkin spec={ULTRON_SKIN} mood={mood} queuedCount={queuedCount} dragging={dragging} />
  );
}
