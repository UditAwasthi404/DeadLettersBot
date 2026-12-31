/**
 * One masked screen plus a separate camera rail.
 * Webcam, labels and padding are never desktop targets.
 */

export interface LiveRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LiveComposite {
  width: number;
  height: number;
  screen: LiveRect;
  camera: LiveRect | null;
  label: LiveRect | null;
}

const CANVAS = { width: 1280, height: 720 };
const RAIL = 280;
const LABEL = 28;

export function composeLiveFrame(sources: { screen: boolean; camera: boolean }): LiveComposite {
  if (!sources.screen && !sources.camera) {
    return { ...CANVAS, screen: { x: 0, y: 0, width: 0, height: 0 }, camera: null, label: null };
  }
  if (sources.screen && !sources.camera) {
    return {
      ...CANVAS,
      screen: { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height },
      camera: null,
      label: null,
    };
  }
  if (!sources.screen && sources.camera) {
    return {
      ...CANVAS,
      screen: { x: 0, y: 0, width: 0, height: 0 },
      camera: { x: 0, y: LABEL, width: CANVAS.width, height: CANVAS.height - LABEL },
      label: { x: 0, y: 0, width: CANVAS.width, height: LABEL },
    };
  }
  const screenWidth = CANVAS.width - RAIL;
  return {
    ...CANVAS,
    screen: { x: 0, y: 0, width: screenWidth, height: CANVAS.height },
    camera: { x: screenWidth, y: LABEL, width: RAIL, height: CANVAS.height - LABEL },
    label: { x: screenWidth, y: 0, width: RAIL, height: LABEL },
  };
}

function inside(point: { x: number; y: number }, rect: LiveRect | null): boolean {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

/** Map a composite point onto the selected desktop. Camera, label and padding return null. */
export function compositePointToDesktop(
  point: { x: number; y: number },
  frame: LiveComposite,
  desktop: { width: number; height: number; originX?: number; originY?: number },
): { x: number; y: number } | null {
  if (!inside(point, frame.screen)) return null;
  const localX = point.x - frame.screen.x;
  const localY = point.y - frame.screen.y;
  const scaleX = frame.screen.width > 1 ? (desktop.width - 1) / (frame.screen.width - 1) : 0;
  const scaleY = frame.screen.height > 1 ? (desktop.height - 1) / (frame.screen.height - 1) : 0;
  return {
    x: Math.round((desktop.originX ?? 0) + localX * scaleX),
    y: Math.round((desktop.originY ?? 0) + localY * scaleY),
  };
}
