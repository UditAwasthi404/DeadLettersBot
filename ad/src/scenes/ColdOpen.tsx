import React from "react";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { theme } from "../theme";
import { Headline, SceneBase, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";

const words = ["What", "if", "your", "computer…", "just", "did", "it?"];
export const ColdOpen: React.FC = () => {
  const frame = useCurrentFrame(); const { width, height } = useVideoConfig(); const { scale, portrait } = useDesign();
  const dot = interpolate(frame, [170, 420], [0, 1], clamp);
  const x = interpolate(dot, [0, 1], [width * .18, width * (portrait ? .5 : .65)]);
  const y = interpolate(dot, [0, 1], [height * .7, height * .43]);
  const textY = portrait ? height * .37 : height * .39;
  return <SceneBase>
    <div style={{ position: "absolute", top: textY, left: "50%", width: portrait ? "88%" : "80%", transform: "translate(-50%,-50%)", display: "flex", flexWrap: "wrap", justifyContent: "center", gap: `${10 * scale}px ${20 * scale}px` }}>
      {words.map((word, i) => {
        const a = interpolate(frame, [28 + i * 18, 52 + i * 18], [0, 1], clamp);
        return <span key={word} style={{ opacity: a, transform: `translateY(${(1 - a) * 22 * scale}px)`, filter: `blur(${(1-a)*7*scale}px)` }}><Headline size={portrait ? 72 : 105}>{word}</Headline></span>;
      })}
    </div>
    <div style={{ position: "absolute", left: x, top: y, width: 12 * scale, height: 12 * scale, borderRadius: 50, background: theme.color.lavenderLight, boxShadow: `0 0 ${28 * scale}px ${theme.color.lavender}, 0 0 ${90 * scale}px ${theme.color.lavender}`, opacity: dot }} />
    <div style={{ position: "absolute", left: "50%", top: "76%", opacity: interpolate(frame, [420, 470], [0, .6], clamp), color: "#8c8998", fontSize: 15 * scale, letterSpacing: ".16em", textTransform: "uppercase", transform: "translateX(-50%)" }}>An idea, taking shape</div>
    <Grain />
  </SceneBase>;
};
