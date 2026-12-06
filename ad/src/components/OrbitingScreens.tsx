import React from "react";
import { ThreeCanvas } from "@remotion/three";
import { interpolate, useCurrentFrame, useVideoConfig } from "remotion";
import { useDesign } from "./useDesign";

const colors = ["#b4a7f5", "#efb8ca", "#a9e3ce", "#ffd9c6", "#d9d1ff"];

export const OrbitingScreens: React.FC<{ opacity?: number }> = ({ opacity = 1 }) => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const { portrait } = useDesign();
  return (
    <div style={{ position: "absolute", inset: 0, opacity }}>
      <ThreeCanvas width={width} height={height} camera={{ position: [0, 0, 7], fov: 42 }} gl={{ alpha: true, antialias: true }}>
        <ambientLight intensity={1.15} />
        <pointLight position={[0, 3, 4]} intensity={3} color="#d9d1ff" />
        <pointLight position={[-3, -1, 2]} intensity={1.1} color="#8a7be0" />
        {colors.map((color, i) => {
          const angle = frame * 0.006 + (Math.PI * 2 * i) / colors.length;
          const radius = portrait ? 2.65 : 3.35;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle * 1.1) * (portrait ? 2.5 : 1.65);
          const z = Math.sin(angle) * 1.2;
          const pitch = Math.sin(angle) * 0.18;
          const scale = interpolate(Math.sin(angle * 1.3), [-1, 1], [0.74, 1.02]);
          return (
            <group key={color} position={[x, y, z]} rotation={[pitch, -angle * 0.22, 0]} scale={scale}>
              <mesh>
                <boxGeometry args={[1.6, 1.02, 0.055]} />
                <meshStandardMaterial color="#25242d" metalness={0.48} roughness={0.26} />
              </mesh>
              <mesh position={[0, 0, 0.034]}>
                <planeGeometry args={[1.46, 0.88]} />
                <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.3} roughness={0.5} />
              </mesh>
              <mesh position={[-0.31, 0.11, 0.04]}>
                <planeGeometry args={[0.58, 0.052]} />
                <meshBasicMaterial color="#ffffff" transparent opacity={0.88} />
              </mesh>
              <mesh position={[-0.32, -0.04, 0.04]}>
                <planeGeometry args={[0.42, 0.034]} />
                <meshBasicMaterial color="#ffffff" transparent opacity={0.45} />
              </mesh>
              <mesh position={[0.43, -0.25, 0.04]}>
                <circleGeometry args={[0.09, 32]} />
                <meshBasicMaterial color="#ffffff" transparent opacity={0.75} />
              </mesh>
            </group>
          );
        })}
      </ThreeCanvas>
    </div>
  );
};
