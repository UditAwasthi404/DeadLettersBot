import React, { CSSProperties, ReactNode } from "react";
import { Img, staticFile } from "remotion";
import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { theme } from "../theme";
import { useDesign } from "./useDesign";

export const clamp = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
export function appear(frame: number, from: number, duration = 30) {
  return interpolate(frame, [from, from + duration], [0, 1], clamp);
}
export const easing = (t: number) => 1 - Math.pow(1 - t, 4);

export const SceneBase: React.FC<{ children: ReactNode; background?: string; style?: CSSProperties }> = ({ children, background = theme.color.black, style }) => (
  <AbsoluteFill style={{ background, color: theme.color.offWhite, fontFamily: theme.font, overflow: "hidden", ...style }}>{children}</AbsoluteFill>
);

export const Glow: React.FC<{ color?: string; size?: number; left?: string; top?: string; opacity?: number }> = ({ color = theme.color.lavender, size = 900, left = "50%", top = "50%", opacity = .2 }) => (
  <div style={{ position: "absolute", width: size, height: size, left, top, transform: "translate(-50%,-50%)", borderRadius: "50%", pointerEvents: "none", background: `radial-gradient(circle, ${color} 0%, transparent 68%)`, filter: "blur(70px)", opacity }} />
);

export const Grain: React.FC = () => (
  <div aria-hidden="true" style={{ position: "absolute", inset: 0, opacity: .035, mixBlendMode: "soft-light", pointerEvents: "none", backgroundImage: `url(${staticFile("grain.svg")})`, backgroundSize: "128px 128px", backgroundRepeat: "repeat" }} />
);

export const KittyImage: React.FC<{ size: number; style?: CSSProperties }> = ({ size, style }) => (
  <Img src={staticFile("kitty/nimbus-kitty.svg")} width={size} height={size} style={{ display: "block", objectFit: "contain", filter: "drop-shadow(0 18px 32px rgba(126,110,224,.35))", ...style }} />
);

export const Headline: React.FC<{ children: ReactNode; size?: number; style?: CSSProperties }> = ({ children, size = 104, style }) => {
  const { scale } = useDesign();
  return <div style={{ fontSize: size * scale, fontWeight: 600, letterSpacing: theme.headlineTracking, lineHeight: .96, textAlign: "center", textWrap: "balance", ...style }}>{children}</div>;
};

export const FrameVignette: React.FC = () => (
  <AbsoluteFill style={{ pointerEvents: "none", background: "radial-gradient(ellipse at center, transparent 38%, rgba(0,0,0,.42) 100%)" }} />
);

export function useLocalFrame() { return useCurrentFrame(); }
