import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";

export const Mark: React.FC<{ label: string; x: string; y: string; from: number; scale?: number }> = ({ label, x, y, from, scale = 1 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p = spring({ frame: Math.max(0, frame - from), fps, config: { damping: 14, stiffness: 140, mass: 0.55 } });
  return (
    <div style={{ position: "absolute", left: x, top: y, opacity: p, transform: `translate(-50%,-50%) scale(${interpolate(p, [0, 1], [0.5, 1])})`, display: "flex", alignItems: "center", gap: 10, filter: "drop-shadow(0 0 18px rgba(180,167,245,.7))" }}>
      <span style={{ display: "grid", placeItems: "center", width: 45*scale, height: 45*scale, borderRadius: "50%", color: "#111", background: "#d9d1ff", font: `600 ${18*scale}px Inter, sans-serif` }}>@{label}</span>
      <span style={{ width: 120, height: 1, background: "linear-gradient(90deg,rgba(217,209,255,.9),transparent)" }} />
    </div>
  );
};
