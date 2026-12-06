import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { SceneBase, Glow, KittyImage, Headline, Grain, clamp } from "../components/SceneBase";
import { useDesign } from "../components/useDesign";
import { theme } from "../theme";

export const Reveal: React.FC = () => {
  const frame = useCurrentFrame(); const { width, height, portrait, scale } = useDesign();
  const pop = interpolate(frame, [5, 53], [0, 1], clamp); const breathe = 1 + Math.sin(frame / 23) * .014;
  const sweep = interpolate(frame, [360, 420], [-1, 2], clamp);
  return <SceneBase background="#09080f">
    <Glow size={width * .64} left="50%" top={portrait ? "37%" : "43%"} opacity={.29} />
    {[0,1,2].map(i => <div key={i} style={{ position: "absolute", left: `${35 + i * 15}%`, top: `${40 + Math.sin(frame * .022 + i) * 5}%`, width: (190 + i*58) * scale, height: (190 + i*58) * scale, borderRadius: "50%", background: `radial-gradient(circle at 35% 32%, rgba(217,209,255,${.16-i*.025}), rgba(180,167,245,${.04-i*.006}) 44%, transparent 72%)`, filter: `blur(${19 * scale}px)`, transform: `translate(-50%,-50%) scale(${pop * (1 + Math.sin(frame/27+i)*.035)})` }} />)}
    <KittyImage size={(portrait ? 470 : 510) * scale} style={{ position: "absolute", left: "50%", top: portrait ? "39%" : "42%", transform: `translate(-50%,-50%) scale(${pop * breathe})`, opacity: pop }} />
    <div style={{ position: "absolute", left: "50%", top: portrait ? "72%" : "76%", transform: "translate(-50%,-50%)", overflow: "hidden", whiteSpace: "nowrap", opacity: interpolate(frame, [245, 292], [0, 1], clamp) }}>
      <Headline size={portrait ? 78 : 118} style={{ background: `linear-gradient(105deg,#f5f5f7 0%,#f5f5f7 40%,${theme.color.lavenderLight} 49%,#fff 52%,#f5f5f7 60%)`, backgroundSize: "240% 100%", backgroundPosition: `${sweep * 100}% 50%`, WebkitBackgroundClip: "text", color: "transparent", filter: "drop-shadow(0 0 24px rgba(180,167,245,.15))" }}>Nimbus Kitty.</Headline>
    </div>
    <div style={{ position: "absolute", top: portrait ? "81%" : "85%", left: "50%", transform: "translateX(-50%)", fontSize: 18*scale, color: "#a6a2b2", letterSpacing: ".08em", opacity: interpolate(frame,[290,330],[0,.8],clamp) }}>A little help, right where you need it.</div>
    <Grain />
  </SceneBase>;
};
