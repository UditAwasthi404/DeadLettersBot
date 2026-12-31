import { useId } from "react";
import type { PetMood } from "./types.ts";

/** Close-up silhouette for the small chat and status icons. */
export function KittyPortrait({ mood }: { mood: PetMood }) {
  const id = useId();
  return (
    <g className="kitten" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <radialGradient id={id} cx=".42" cy=".28" r=".78">
          <stop stopColor="#fffaff" />
          <stop offset=".55" stopColor="var(--kitty-coat, #d6cbff)" />
          <stop offset="1" stopColor="color-mix(in srgb, var(--kitty-coat, #d6cbff) 74%, #251748)" />
        </radialGradient>
      </defs>
      <g className="kitten-head">
        {[-1, 1].map(side => (
          <g key={side} transform={`translate(90 0) scale(${side} 1)`}>
            <g className={side === 1 ? "kitten-right" : "kitten-left"}>
              <path d="M22 54Q61 -3 66 16Q73 43 64 87Z" fill={`url(#${id})`} />
              <path d="M37 55L57 28L57 59Z" fill="#fc98b6" />
            </g>
          </g>
        ))}
        <path fill={`url(#${id})`} d="M20 94Q21 38 90 37T160 94Q171 153 90 155T20 94" />
        <path fill="color-mix(in srgb, var(--kitty-coat, #d6cbff) 68%, #251748)" d="M65 41Q71 62 78 57L80 38L88 37Q95 78 100 38L111 39L107 58Q115 59 121 43Q93 32 65 41" />
        <path fill="#fff6ef" d="M39 119Q48 105 69 111Q90 93 111 111Q132 105 141 119Q132 149 90 149T39 119" />
        <g className="kitten-gaze">
          {[58, 122].map(x => (
            <g key={x} transform={`translate(${x} 90)`}>
              <ellipse cy="19" rx="15" ry="6" fill="#ff89aa" />
              {mood === "success" || mood === "sleeping" ? (
                <path d={mood === "success" ? "M-13 1Q0 -16 13 1" : "M-13 0Q0 13 13 0"} stroke="#281c45" strokeWidth="7" fill="none" />
              ) : (
                <g className="kitten-lid">
                  <ellipse rx="16" ry="20" fill="#261e48" />
                  <path d="M-12 6Q0 18 12 6Q0 28 -12 6" fill="#927fff" />
                  <circle cx="-5" cy="-7" r="6" fill="white" />
                  <circle cx="7" cy="3" r="2.7" fill="white" />
                </g>
              )}
            </g>
          ))}
        </g>
        <path d="M84 109Q90 106 96 109L90 115Z" fill="#8c4367" />
        <path className="kitten-mouth" d="M77 118Q84 126 90 115Q96 126 103 118" fill="none" stroke="#473059" strokeWidth="4" />
        <path d="M30 112L14 109M31 121L16 126M150 112L166 109M149 121L164 126" stroke="#fff1f9" strokeWidth="4" />
      </g>
      {mood === "thinking" ? (
        <g className="kitty-thinking-dots" fill="#fff">
          {[73,90,107].map(x => <circle key={x} cx={x} cy="24" r="6" />)}
        </g>
      ) : (
        <path className="kitten-cloud" fill="#fff" d="M71 33a9 9 0 0 1 5-17a14 14 0 0 1 28 0a9 9 0 0 1 5 17Z" />
      )}
      {mood === "success" && (
        <path className="kitty-sparkles" fill="#ffe484" d="M146 32l5 13 13 5-13 5-5 13-5-13-13-5 13-5Z" />
      )}
      {mood === "attention" && <circle className="kitty-attention-badge" cx="145" cy="44" r="13" />}
      {mood === "error" && <path className="kitty-sweat" d="M148 49q-21 28 0 28t0-28" fill="#78eaff" />}
      {mood === "working" && <circle className="kitty-progress" cx="90" cy="137" r="14" />}
      {mood === "working" && [60,120].map(x => (
        <ellipse key={x} className={x === 120 ? "kitty-typing-paw kitty-typing-paw-right" : "kitty-typing-paw"} cx={x} cy="142" rx="18" ry="13" fill="#eee7ff" stroke="#9580de" strokeWidth="3" />
      ))}
    </g>
  );
}
