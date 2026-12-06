import React from "react";
import { Img, staticFile } from "remotion";
import { useDesign } from "./useDesign";

export const ScreenFrame: React.FC<{
  scale?: number;
  rotate?: number;
  children?: React.ReactNode;
  style?: React.CSSProperties;
  showRealUI?: boolean;
  label?: string;
  width?: string | number;
}> = ({ scale = 1, rotate = 0, children, style, showRealUI = true, label, width }) => {
  const { portrait } = useDesign();
  return (
    <div
      style={{
        width: width ?? (portrait ? "92vw" : "min(70vw, 1360px)"),
        aspectRatio: portrait ? "1.14 / 1" : "1.66 / 1",
        borderRadius: portrait ? 28 : 38,
        padding: portrait ? 8 : 11,
        background: "linear-gradient(145deg, #44434c, #17171b 24%, #08080a 75%, #34333b)",
        boxShadow: "0 70px 140px rgba(0,0,0,.56), 0 0 1px rgba(255,255,255,.85) inset, 0 0 60px rgba(180,167,245,.08)",
        transform: `perspective(1800px) rotateY(${rotate}deg) scale(${scale})`,
        overflow: "hidden",
        position: "relative",
        ...style,
      }}
    >
      <div style={{ width: "100%", height: "100%", overflow: "hidden", borderRadius: portrait ? 22 : 29, background: "#111" }}>
        {showRealUI ? (
          <Img src={staticFile("ui/desktop-chat-1440.png")} style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "center" }} />
        ) : children}
      </div>
      {label && <div style={{ position: "absolute", left: 20, bottom: 15, padding: "8px 12px", borderRadius: 99, background: "rgba(0,0,0,.72)", color: "rgba(255,255,255,.65)", fontSize: 12, letterSpacing: ".08em", textTransform: "uppercase", backdropFilter: "blur(12px)" }}>{label}</div>}
      <div style={{ position: "absolute", inset: 1, borderRadius: "inherit", border: "1px solid rgba(255,255,255,.18)", pointerEvents: "none" }} />
    </div>
  );
};
