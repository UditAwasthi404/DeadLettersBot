import type { DragEvent, MouseEvent, PointerEvent } from "react";
import type { PetSize } from "./types";

export type KittyMood =
  | "idle"
  | "hover"
  | "listening"
  | "thinking"
  | "working"
  | "success"
  | "attention"
  | "error"
  | "sleeping";

interface NimbusKittyProps {
  mood: KittyMood;
  size: PetSize;
  queuedCount: number;
  onActivate: () => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: () => void;
  onPointerLeave: () => void;
  onMouseMove: (event: MouseEvent<HTMLButtonElement>) => void;
  onDropFiles: (files: FileList) => void;
}

export function NimbusKitty({
  mood,
  size,
  queuedCount,
  onActivate,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerLeave,
  onMouseMove,
  onDropFiles,
}: NimbusKittyProps) {
  return (
    <button
      type="button"
      className="nimbus-kitty-button"
      aria-label="Open Nimbus Kitty input"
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
        className={`nimbus-kitty nimbus-kitty--${mood} nimbus-kitty--${size.toLowerCase()}`}
        viewBox={size === "S" ? "-10 -10 200 200" : size === "L" ? "10 10 160 160" : "0 0 180 180"}
        aria-hidden="true"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <radialGradient id="nimbus-fur" cx="35%" cy="25%" r="80%">
            <stop offset="0" stopColor="#d9d1ff" />
            <stop offset=".48" stopColor="#b4a7f5" />
            <stop offset="1" stopColor="#8a7be0" />
          </radialGradient>
          <linearGradient id="nimbus-ear" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="#c9c0ff" />
            <stop offset="1" stopColor="#8a7be0" />
          </linearGradient>
          <radialGradient id="nimbus-eye" cx="35%" cy="27%" r="80%">
            <stop stopColor="#635aa6" />
            <stop offset=".58" stopColor="#342e5b" />
            <stop offset="1" stopColor="#211e38" />
          </radialGradient>
          <filter id="nimbus-shadow" x="-30%" y="-30%" width="160%" height="180%">
            <feDropShadow dx="0" dy="5" stdDeviation="5" floodColor="#423a80" floodOpacity=".28" />
          </filter>
          <filter id="nimbus-glow" x="-80%" y="-80%" width="260%" height="260%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <ellipse className="kitty-ground-shadow" cx="90" cy="160" rx="45" ry="8" />
        <g className="kitty-tail" filter="url(#nimbus-shadow)">
          <path
            d="M126 130c19 4 30-4 31-17 1-7-3-13-9-15-7-2-13 4-10 10 2 4 7 4 9 2"
            fill="none"
            stroke="#8a7be0"
            strokeLinecap="round"
            strokeWidth="15"
          />
          <path
            d="M126 127c15 3 24-2 26-10"
            fill="none"
            stroke="#d9d1ff"
            strokeLinecap="round"
            strokeWidth="4"
            opacity=".72"
          />
        </g>
        <g className="kitty-body" filter="url(#nimbus-shadow)">
          <ellipse cx="90" cy="126" rx="43" ry="34" fill="url(#nimbus-fur)" />
          <ellipse cx="90" cy="132" rx="26" ry="23" fill="#fff2e8" />
          <ellipse cx="60" cy="151" rx="18" ry="10" fill="#b4a7f5" />
          <ellipse cx="120" cy="151" rx="18" ry="10" fill="#b4a7f5" />
        </g>
        <g className="kitty-ears" filter="url(#nimbus-shadow)">
          <path
            className="kitty-ear kitty-ear-left"
            d="M45 62 43 24c0-5 5-8 9-4l28 28z"
            fill="url(#nimbus-ear)"
          />
          <path className="kitty-ear-inner" d="m51 50-1-18 15 15z" fill="#f2a5bc" opacity=".8" />
          <path
            className="kitty-ear kitty-ear-right"
            d="m105 48 27-28c4-4 10-1 9 5l-5 38z"
            fill="url(#nimbus-ear)"
          />
          <path className="kitty-ear-inner" d="m119 47 14-15-2 20z" fill="#f2a5bc" opacity=".8" />
        </g>
        <g className="kitty-head" filter="url(#nimbus-shadow)">
          <ellipse cx="90" cy="81" rx="55" ry="49" fill="url(#nimbus-fur)" />
          <ellipse
            cx="61"
            cy="48"
            rx="16"
            ry="9"
            fill="#fff"
            opacity=".13"
            transform="rotate(-23 61 48)"
          />
        </g>
        <g className="kitty-cloud" filter="url(#nimbus-glow)">
          <circle cx="81" cy="25" r="10" fill="#fff" />
          <circle cx="94" cy="19" r="13" fill="#fff" />
          <circle cx="107" cy="25" r="9" fill="#fff" />
          <ellipse cx="94" cy="28" rx="20" ry="8" fill="#fff" />
          <path
            d="M83 26c7-4 14-4 22 0"
            fill="none"
            stroke="#e9e3ff"
            strokeLinecap="round"
            strokeWidth="2"
          />
        </g>
        <g className="kitty-eyes">
          {mood === "success" ? (
            <g fill="none" stroke="#30294f" strokeLinecap="round" strokeWidth="3.5">
              <path d="m56 79 8 7 8-7" />
              <path d="m105 79 8 7 8-7" />
            </g>
          ) : mood === "sleeping" ? (
            <g fill="none" stroke="#30294f" strokeLinecap="round" strokeWidth="3">
              <path d="M55 83q9 8 18 0" />
              <path d="M105 83q9 8 18 0" />
            </g>
          ) : (
            <>
              <g className="kitty-eye kitty-eye-left">
                <ellipse cx="66" cy="78" rx="12" ry="15" fill="url(#nimbus-eye)" />
                <ellipse className="kitty-pupil" cx="66" cy="80" rx="5.8" ry="9" fill="#17152b" />
                <ellipse cx="61" cy="72" rx="4.2" ry="5" fill="#fff" />
                <circle cx="71" cy="84" r="2" fill="#d9d1ff" />
              </g>
              <g className="kitty-eye kitty-eye-right">
                <ellipse cx="114" cy="78" rx="12" ry="15" fill="url(#nimbus-eye)" />
                <ellipse className="kitty-pupil" cx="114" cy="80" rx="5.8" ry="9" fill="#17152b" />
                <ellipse cx="109" cy="72" rx="4.2" ry="5" fill="#fff" />
                <circle cx="119" cy="84" r="2" fill="#d9d1ff" />
              </g>
            </>
          )}
        </g>
        <g className="kitty-face">
          <ellipse cx="51" cy="99" rx="9" ry="5" fill="#f38fae" opacity=".62" />
          <ellipse cx="129" cy="99" rx="9" ry="5" fill="#f38fae" opacity=".62" />
          <ellipse cx="90" cy="98" rx="19" ry="13" fill="#fff2e8" />
          <path d="m86 94 4 3 4-3c1 5-1 7-4 7s-5-2-4-7z" fill="#dc8ca4" />
          <path
            d="M90 101c-3 5-8 5-10 1m10-1c3 5 8 5 10 1"
            fill="none"
            stroke="#493d66"
            strokeLinecap="round"
            strokeWidth="2"
          />
          {mood === "error" && (
            <path className="kitty-sweat" d="M143 60c-7 8-6 13 0 14 6-1 7-6 0-14z" fill="#9ee6f2" />
          )}
        </g>
        <g className="kitty-paw kitty-paw-left" filter="url(#nimbus-shadow)">
          <ellipse cx="61" cy="139" rx="13" ry="9" fill="#d9d1ff" />
        </g>
        <g className="kitty-paw kitty-paw-right" filter="url(#nimbus-shadow)">
          <ellipse cx="119" cy="139" rx="13" ry="9" fill="#d9d1ff" />
        </g>
        {mood === "working" && (
          <g className="kitty-laptop">
            <circle className="kitty-progress-track" cx="90" cy="137" r="21" />
            <circle className="kitty-progress" cx="90" cy="137" r="21" />
            <path d="M76 122h28v18H76z" rx="3" fill="#242139" />
            <path d="M71 141h38l-4 4H75z" fill="#8175d4" />
            <path d="M80 127h20v9H80z" fill="#b4a7f5" opacity=".78" />
            <ellipse className="kitty-typing-paw" cx="73" cy="135" rx="8" ry="6" fill="#d9d1ff" />
            <ellipse
              className="kitty-typing-paw kitty-typing-paw-right"
              cx="107"
              cy="135"
              rx="8"
              ry="6"
              fill="#d9d1ff"
            />
          </g>
        )}
        {mood === "thinking" && (
          <g className="kitty-thinking-dots" fill="#988be8">
            <circle cx="129" cy="47" r="3" />
            <circle cx="139" cy="37" r="3" />
            <circle cx="147" cy="25" r="3" />
          </g>
        )}
        {mood === "sleeping" && (
          <text className="kitty-zzz" x="126" y="42">
            z z
          </text>
        )}
        {mood === "success" && (
          <g className="kitty-sparkles" fill="#fff4a8">
            <path d="M39 83q2-9 4-11 1 8 6 10-6 1-8 6z" />
            <path d="M133 116q2-8 4-10 1 7 5 9-5 1-7 5z" />
            <circle cx="43" cy="115" r="2" />
            <circle cx="141" cy="79" r="2" />
          </g>
        )}
        {mood === "attention" && (
          <circle className="kitty-attention-badge" cx="142" cy="44" r="9" />
        )}
        {queuedCount > 0 && (
          <g className="kitty-queue-badge">
            <circle cx="145" cy="48" r="10" />
            <text x="145" y="52" textAnchor="middle">
              {queuedCount > 9 ? "9+" : queuedCount}
            </text>
          </g>
        )}
      </svg>
    </button>
  );
}
