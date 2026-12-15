import type { PetMood } from "../types.ts";

/**
 * Rendered (raster) pet skin. One transparent 360x360 pose per state, layered with the
 * shared kitty-* rig classes so pet.css motion (breathe, celebrate, badges, progress ring,
 * thinking dots, zzz, sparkles) still applies, plus pet-skins.css extras
 * (real blink swap, eye-glow pulse, scanline, glitch, drag squash).
 * Draws with SVG image elements so the pet-skins test still rejects HTML img tags.
 */
export type PoseId =
  | "idle"
  | "blink"
  | "thinking"
  | "working"
  | "done"
  | "error"
  | "sleep"
  | "drag";
export type PoseSet = Record<PoseId, string>;

export interface RenderedSkinSpec {
  id: "deadletter" | "ultron";
  poses: PoseSet;
  /** Eye centres in the 180x180 viewBox for the idle/blink pose (glow overlay). */
  eyes: [number, number, number, number];
  eyeRadius: number;
  glow: string;
  accent: string;
  /** Which pose each mood shows. */
  moodPose: Record<PetMood, PoseId>;
}

/** The render fills its 360px canvas; inset it so badges, dots and the ring have room (like Kitty's 180 box). */
const FRAME = "translate(14 20) scale(0.8444)";

const BLINKING: PetMood[] = ["idle", "hover", "listening", "attention"];

export function RenderedSkin({
  spec,
  mood,
  queuedCount,
  dragging = false,
}: {
  spec: RenderedSkinSpec;
  mood: PetMood;
  queuedCount: number;
  dragging?: boolean;
}) {
  const pose: PoseId = dragging ? "drag" : spec.moodPose[mood];
  const id = spec.id;
  const blinks = !dragging && BLINKING.includes(mood) && pose === "idle";
  const [lx, ly, rx, ry] = spec.eyes;
  return (
    <>
      <defs>
        <radialGradient id={`${id}-eye-glow`}>
          <stop offset="0" stopColor={spec.glow} stopOpacity=".95" />
          <stop offset=".45" stopColor={spec.glow} stopOpacity=".45" />
          <stop offset="1" stopColor={spec.glow} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-aura`}>
          <stop offset="0" stopColor={spec.accent} stopOpacity=".34" />
          <stop offset="1" stopColor={spec.accent} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-shadow`}>
          <stop
            offset="0"
            stopColor={id === "ultron" ? "#ff1f3d" : "#000"}
            stopOpacity={id === "ultron" ? ".55" : ".5"}
          />
          <stop offset="1" stopColor={id === "ultron" ? "#ff1f3d" : "#000"} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-scan`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={spec.accent} stopOpacity="0" />
          <stop offset=".5" stopColor={spec.accent} stopOpacity=".85" />
          <stop offset="1" stopColor={spec.accent} stopOpacity="0" />
        </linearGradient>
        {/* Referenced from inside the FRAME group, so the mask lives in that same 180 space. */}
        <mask
          id={`${id}-pose-mask`}
          maskUnits="userSpaceOnUse"
          maskContentUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="180"
          height="180"
          style={{ maskType: "alpha" }}
        >
          <image href={spec.poses[pose]} x="0" y="0" width="180" height="180" />
        </mask>
        {/* Decode every pose up front so a drag swap does not hitch. */}
        <g>
          {(Object.keys(spec.poses) as PoseId[]).map((key) => (
            <image key={key} href={spec.poses[key]} width="1" height="1" />
          ))}
        </g>
      </defs>

      <ellipse className="kitty-ground-shadow pet-r-shadow" cx="90" cy="173" rx="54" ry="8" />

      {/* aura / "cloud" slot: soft halo, spins up while thinking */}
      <g className="kitty-cloud pet-r-aura">
        <circle cx="90" cy="84" r="70" fill={`url(#${id}-aura)`} />
        {mood === "thinking" && (
          <circle
            className="pet-r-orbit"
            cx="90"
            cy="84"
            r="74"
            fill="none"
            stroke={spec.accent}
            strokeWidth="1.2"
            strokeDasharray="3 9"
            strokeLinecap="round"
            opacity=".7"
          />
        )}
      </g>

      {/* tail slot: signal arcs (deadletter) / thruster glow (ultron) live in the render; keep the hook for pet.css */}
      <g className="kitty-tail pet-r-tail" />

      <g className={`kitty-body pet-r-body pet-r-pose--${pose}`}>
        <g transform={FRAME}>
          <g className="kitty-head pet-r-pose">
            <image
              className="pet-r-image"
              href={spec.poses[pose]}
              x="0"
              y="0"
              width="180"
              height="180"
            />
            {blinks && (
              <image
                className="pet-r-blink"
                href={spec.poses.blink}
                x="0"
                y="0"
                width="180"
                height="180"
              />
            )}
            {/* scanline sweep, clipped to the character silhouette */}
            <g mask={`url(#${id}-pose-mask)`}>
              <rect
                className="pet-r-scan"
                x="0"
                y="-16"
                width="180"
                height="16"
                fill={`url(#${id}-scan)`}
              />
            </g>
          </g>
          <g className="kitty-ears" />
          {pose === "idle" && (
            <g className="kitty-eyes pet-r-eyes">
              <g className="kitty-eye kitty-eye-left">
                <circle
                  className="kitty-pupil"
                  cx={lx}
                  cy={ly}
                  r={spec.eyeRadius}
                  fill={`url(#${id}-eye-glow)`}
                />
              </g>
              <g className="kitty-eye kitty-eye-right">
                <circle
                  className="kitty-pupil"
                  cx={rx}
                  cy={ry}
                  r={spec.eyeRadius}
                  fill={`url(#${id}-eye-glow)`}
                />
              </g>
            </g>
          )}
        </g>
      </g>

      <g className="kitty-face">
        {mood === "error" &&
          (id === "ultron" ? (
            <path
              className="kitty-sweat"
              d="M146 40l-7 11h6l-5 11 11-14h-6l5-8z"
              fill={spec.accent}
            />
          ) : (
            <path className="kitty-sweat" d="M146 44c-6 7-5 11 0 12 5-1 6-5 0-12z" fill="#9DB5FF" />
          ))}
      </g>
      <g className="kitty-paw kitty-paw-left" />
      <g className="kitty-paw kitty-paw-right" />

      {mood === "working" && (
        <g className="kitty-laptop pet-r-working">
          <circle className="kitty-progress-track" cx="152" cy="150" r="13" />
          <circle className="kitty-progress" cx="152" cy="150" r="13" />
          <circle
            className="kitty-typing-paw pet-r-key"
            cx="88"
            cy="152"
            r="2.4"
            fill={spec.glow}
          />
          <circle
            className="kitty-typing-paw kitty-typing-paw-right pet-r-key"
            cx="100"
            cy="150"
            r="2.4"
            fill={spec.glow}
          />
        </g>
      )}
      {mood === "thinking" && (
        <g className="kitty-thinking-dots" fill={spec.accent}>
          <circle cx="136" cy="48" r="3" />
          <circle cx="146" cy="38" r="3.4" />
          <circle cx="155" cy="27" r="3.8" />
        </g>
      )}
      {mood === "sleeping" && (
        <text className="kitty-zzz" x="128" y="46">
          z z
        </text>
      )}
      {mood === "success" && (
        <g className="kitty-sparkles" fill={spec.glow}>
          <path d="M30 60q2-9 4-11 1 8 7 10-6 1-8 7z" />
          <path d="M146 96q2-8 4-10 1 7 6 9-5 1-7 6z" />
          <path d="M150 38q1.5-6 3-7.5 .8 5.5 5 7-4.5 1-5.5 5z" />
          <circle cx="36" cy="112" r="2" />
          <circle cx="160" cy="70" r="2" />
        </g>
      )}
      {mood === "attention" && <circle className="kitty-attention-badge" cx="146" cy="40" r="8" />}
      {queuedCount > 0 && (
        <g className="kitty-queue-badge">
          <circle cx="148" cy="44" r="10" />
          <text x="148" y="48" textAnchor="middle">
            {queuedCount > 9 ? "9+" : queuedCount}
          </text>
        </g>
      )}
    </>
  );
}
