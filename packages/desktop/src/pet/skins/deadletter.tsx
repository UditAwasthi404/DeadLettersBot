import blink from "../../assets/deadletter/pet/blink.webp";
import done from "../../assets/deadletter/pet/done.webp";
import drag from "../../assets/deadletter/pet/drag.webp";
import error from "../../assets/deadletter/pet/error.webp";
import idle from "../../assets/deadletter/pet/idle.webp";
import sleep from "../../assets/deadletter/pet/sleep.webp";
import thinking from "../../assets/deadletter/pet/thinking.webp";
import working from "../../assets/deadletter/pet/working.webp";
import type { PetMood } from "../types.ts";
import { RenderedSkin, type RenderedSkinSpec } from "./RenderedSkin.tsx";

export const DEADLETTER_SKIN: RenderedSkinSpec = {
  id: "deadletter",
  poses: { idle, blink, thinking, working, done, error, sleep, drag },
  eyes: [65.3, 81.6, 103.3, 81.6],
  eyeRadius: 11,
  glow: "#9DB5FF",
  accent: "#7C9CFF",
  moodPose: {
    idle: "idle",
    hover: "idle",
    listening: "idle",
    thinking: "thinking",
    working: "working",
    success: "done",
    attention: "drag",
    error: "error",
    sleeping: "sleep",
  },
};

export function DeadletterSkin({
  mood,
  queuedCount,
  dragging,
}: { mood: PetMood; queuedCount: number; dragging?: boolean }) {
  return (
    <RenderedSkin
      spec={DEADLETTER_SKIN}
      mood={mood}
      queuedCount={queuedCount}
      dragging={dragging}
    />
  );
}
