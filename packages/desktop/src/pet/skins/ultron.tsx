import type { PetMood } from "../types.ts";

/** Chrome sentinel head. SVG only — animations come from the shared rig classes. */
export function UltronSkin({ mood, queuedCount }: { mood: PetMood; queuedCount: number }) {
  const dim = mood === "sleeping";
  return (
    <>
      <defs>
        <linearGradient id="ul-chrome" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#9aa0a8" />
          <stop offset=".45" stopColor="#2a2d33" />
          <stop offset="1" stopColor="#0b0c0e" />
        </linearGradient>
      </defs>
      <ellipse className="kitty-ground-shadow" cx="90" cy="162" rx="36" ry="6" fill="#ff1f3d" opacity=".25" />
      <g className="kitty-tail">
        <path d="M90 150 78 168h24z" fill="#ff1f3d" opacity={mood === "working" ? 0.9 : 0.45} />
      </g>
      <g className="kitty-body">
        <path d="M50 70 90 42 130 70 118 140 62 140z" fill="url(#ul-chrome)" stroke="#ff1f3d" strokeWidth="1.2" />
      </g>
      <g className="kitty-ears">
        <path className="kitty-ear kitty-ear-left" d="M58 72 48 40 78 64z" fill="#1a1c20" />
        <path className="kitty-ear-inner" d="M62 70 54 48 74 64z" fill="#ff1f3d" opacity=".5" />
        <path className="kitty-ear kitty-ear-right" d="M122 72 132 40 102 64z" fill="#1a1c20" />
      </g>
      <g className="kitty-head">
        <path d="M78 58h24l-4 14H82z" fill="#ff1f3d" opacity=".85" />
      </g>
      <g className="kitty-cloud">
        <path d="M64 88h52" stroke="#ff1f3d" strokeWidth={mood === "thinking" ? 3 : 1} opacity=".7" />
      </g>
      <g className="kitty-eyes">
        {dim ? (
          <g stroke="#ff1f3d" strokeWidth="1.5">
            <path d="M68 96h16" />
            <path d="M96 96h16" />
          </g>
        ) : (
          <>
            <g className="kitty-eye kitty-eye-left">
              <rect x="66" y="90" width="18" height={mood === "success" ? 8 : 5} fill="#ff1f3d" />
              <rect className="kitty-pupil" x="72" y="91" width="6" height="3" fill="#fff" opacity={mood === "success" ? 1 : 0.3} />
            </g>
            <g className="kitty-eye kitty-eye-right">
              <rect x="96" y="90" width="18" height={mood === "success" ? 8 : 5} fill="#ff1f3d" />
              <rect className="kitty-pupil" x="102" y="91" width="6" height="3" fill="#fff" opacity={mood === "success" ? 1 : 0.3} />
            </g>
          </>
        )}
      </g>
      <g className="kitty-face">
        {mood === "error" && (
          <path className="kitty-sweat" d="M40 80h8M132 88h8" stroke="#ff1f3d" strokeWidth="2" />
        )}
      </g>
      <g className="kitty-paw kitty-paw-left">
        <path d="M62 132h12l-2 8H64z" fill="#2a2d33" />
      </g>
      <g className="kitty-paw kitty-paw-right">
        <path d="M106 132h12l-2 8h-8z" fill="#2a2d33" />
      </g>
      {mood === "working" && (
        <g className="kitty-laptop">
          <circle className="kitty-progress-track" cx="90" cy="148" r="16" fill="none" stroke="#2a2d33" />
          <circle className="kitty-progress" cx="90" cy="148" r="16" fill="none" stroke="#ff1f3d" strokeDasharray="24 80" />
          <ellipse className="kitty-typing-paw" cx="74" cy="136" rx="5" ry="3" fill="#ff1f3d" />
          <ellipse className="kitty-typing-paw kitty-typing-paw-right" cx="106" cy="136" rx="5" ry="3" fill="#ff1f3d" />
        </g>
      )}
      {mood === "thinking" && (
        <g className="kitty-thinking-dots" fill="#ff1f3d">
          <circle cx="120" cy="70" r="2" />
          <circle cx="128" cy="62" r="2" />
          <circle cx="134" cy="52" r="2" />
        </g>
      )}
      {mood === "sleeping" && (
        <text className="kitty-zzz" x="124" y="50" fill="#8a8f98">
          z
        </text>
      )}
      {mood === "success" && (
        <g className="kitty-sparkles" fill="#fff">
          <circle cx="48" cy="100" r="2" />
          <circle cx="132" cy="100" r="2" />
        </g>
      )}
      {mood === "attention" && <circle className="kitty-attention-badge" cx="128" cy="56" r="5" fill="#ff1f3d" />}
      {queuedCount > 0 && (
        <g className="kitty-queue-badge">
          <circle cx="132" cy="58" r="8" fill="#050506" stroke="#ff1f3d" />
          <text x="132" y="61" textAnchor="middle" fill="#ff1f3d" fontSize="9">
            {queuedCount > 9 ? "9+" : queuedCount}
          </text>
        </g>
      )}
    </>
  );
}
