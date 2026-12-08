import type { PetMood } from "../types.ts";

/** Envelope character. Same part classes as the Kitty rig so pet.css animations apply. */
export function DeadletterSkin({ mood, queuedCount }: { mood: PetMood; queuedCount: number }) {
  const eyesClosed = mood === "sleeping" || mood === "success";
  return (
    <>
      <defs>
        <linearGradient id="dl-paper" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#eef1f8" />
          <stop offset="1" stopColor="#c9d2e6" />
        </linearGradient>
      </defs>
      <ellipse className="kitty-ground-shadow" cx="90" cy="160" rx="40" ry="7" fill="#1b2233" opacity=".25" />
      <g className="kitty-tail">
        <path d="M128 120c16 2 22-8 18-16" fill="none" stroke="#7c9cff" strokeWidth="3" />
        <path d="M146 100c6-8 4-14-2-16" fill="none" stroke="#9db5ff" strokeWidth="2" />
      </g>
      <g className="kitty-body">
        <path d="M48 78h84l-10 62H58z" fill="url(#dl-paper)" stroke="#1b2233" strokeWidth="2" />
        <path d="M48 78 90 112 132 78" fill="#c9d2e6" />
      </g>
      <g className="kitty-ears">
        <path className="kitty-ear kitty-ear-left" d="M48 78 90 40 90 78z" fill="#eef1f8" />
        <path className="kitty-ear-inner" d="M58 78 90 52 90 78z" fill="#c9d2e6" />
        <path className="kitty-ear kitty-ear-right" d="M132 78 90 40 90 78z" fill="#eef1f8" />
      </g>
      <g className="kitty-head">
        <circle cx="90" cy="96" r="10" fill="#ff6b6b" />
      </g>
      <g className="kitty-cloud" opacity=".7">
        <path d="M70 48c8-10 22-10 30 0" fill="none" stroke="#9db5ff" strokeWidth="2" />
      </g>
      <g className="kitty-eyes">
        {eyesClosed ? (
          <g fill="none" stroke="#1b2233" strokeWidth="2">
            <path d="M72 96h8" />
            <path d="M100 96h8" />
          </g>
        ) : (
          <>
            <g className="kitty-eye kitty-eye-left">
              <circle cx="76" cy="96" r="3" fill="#1b2233" />
              <circle className="kitty-pupil" cx="77" cy="95" r="1" fill="#fff" />
            </g>
            <g className="kitty-eye kitty-eye-right">
              <circle cx="104" cy="96" r="3" fill="#1b2233" />
              <circle className="kitty-pupil" cx="105" cy="95" r="1" fill="#fff" />
            </g>
          </>
        )}
      </g>
      <g className="kitty-face">
        {mood === "success" && <path d="M86 100 90 104 98 92" fill="none" stroke="#fff" strokeWidth="2" />}
        {mood === "error" && <path className="kitty-sweat" d="M120 70c-4 6 0 10 4 8 2-4 0-8-4-8z" fill="#9db5ff" />}
      </g>
      <g className="kitty-paw kitty-paw-left">
        <rect x="58" y="132" width="14" height="8" rx="2" fill="#eef1f8" stroke="#1b2233" />
      </g>
      <g className="kitty-paw kitty-paw-right">
        <rect x="108" y="132" width="14" height="8" rx="2" fill="#eef1f8" stroke="#1b2233" />
      </g>
      {mood === "working" && (
        <g className="kitty-laptop">
          <circle className="kitty-progress-track" cx="90" cy="150" r="14" fill="none" stroke="#c9d2e6" />
          <circle className="kitty-progress" cx="90" cy="150" r="14" fill="none" stroke="#7c9cff" strokeDasharray="20 70" />
          <ellipse className="kitty-typing-paw" cx="74" cy="140" rx="6" ry="4" fill="#eef1f8" />
          <ellipse className="kitty-typing-paw kitty-typing-paw-right" cx="106" cy="140" rx="6" ry="4" fill="#eef1f8" />
        </g>
      )}
      {mood === "thinking" && (
        <g className="kitty-thinking-dots" fill="#7c9cff">
          <circle cx="118" cy="50" r="3" />
          <circle cx="128" cy="42" r="3" />
          <circle cx="136" cy="32" r="3" />
        </g>
      )}
      {mood === "sleeping" && (
        <text className="kitty-zzz" x="120" y="48" fill="#7c9cff">
          z
        </text>
      )}
      {mood === "success" && (
        <g className="kitty-sparkles" fill="#9db5ff">
          <circle cx="48" cy="70" r="2" />
          <circle cx="132" cy="64" r="2" />
        </g>
      )}
      {mood === "attention" && <circle className="kitty-attention-badge" cx="128" cy="58" r="6" fill="#ff6b6b" />}
      {queuedCount > 0 && (
        <g className="kitty-queue-badge">
          <circle cx="132" cy="60" r="8" fill="#1b2233" />
          <text x="132" y="63" textAnchor="middle" fill="#eef1f8" fontSize="9">
            {queuedCount > 9 ? "9+" : queuedCount}
          </text>
        </g>
      )}
    </>
  );
}
