export const theme = {
  color: {
    black: "#000000",
    offWhite: "#f5f5f7",
    lavender: "#b4a7f5",
    lavenderLight: "#d9d1ff",
    lavenderDeep: "#8a7be0",
    indigo: "#15152a",
    warm: "#f5ae82",
    peach: "#ffd9c6",
    mint: "#a9e3ce",
    pink: "#efb8ca",
    glass: "rgba(24, 23, 31, .76)",
  },
  font: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  headlineTracking: "-0.03em",
  ease: "cubic-bezier(0.22, 1, 0.36, 1)",
  fps: 60,
  durationFrames: 3600,
  transitionFrames: 18,
} as const;

export const cuts = {
  cold: 489,
  reveal: 618,
  chapter: 378,
  finale: 729,
} as const;

export const chapterCuts = [
  { title: "It sees.", tone: "indigo" },
  { title: "It types like you.", tone: "warm" },
  { title: "It asks first.", tone: "lavender" },
  { title: "It checks its work.", tone: "mint" },
  { title: "It lives on your desktop.", tone: "pink" },
] as const;
