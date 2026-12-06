import { useVideoConfig } from "remotion";

export function useDesign() {
  const { width, height } = useVideoConfig();
  const portrait = height > width;
  const scale = portrait ? width / 1080 : width / 1920;
  return { width, height, portrait, scale };
}
