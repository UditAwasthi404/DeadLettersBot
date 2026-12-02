/** Fit a remote framebuffer into a viewport with object-fit:contain letterboxing. */

export type FitRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
};

export const DEFAULT_FRAME_WIDTH = 1920;
export const DEFAULT_FRAME_HEIGHT = 1080;

/** Largest rect of frameW×frameH that fits inside the container, centered. */
export function containRect(
  containerW: number,
  containerH: number,
  frameW: number,
  frameH: number,
): FitRect {
  if (containerW <= 0 || containerH <= 0 || frameW <= 0 || frameH <= 0) {
    return { x: 0, y: 0, width: 0, height: 0, scale: 0 };
  }
  const scale = Math.min(containerW / frameW, containerH / frameH);
  const width = frameW * scale;
  const height = frameH * scale;
  return {
    x: (containerW - width) / 2,
    y: (containerH - height) / 2,
    width,
    height,
    scale,
  };
}

/**
 * Map a client (CSS pixel) point through a rendered frame rectangle into
 * framebuffer coordinates. Uses the frame's on-screen box — not the outer
 * letterbox container — so clicks stay aligned after contain-fit scaling.
 */
export function mapPointToFrame(
  clientX: number,
  clientY: number,
  frameRect: Pick<DOMRectReadOnly, "left" | "top" | "width" | "height">,
  frameW: number,
  frameH: number,
): { x: number; y: number } | null {
  if (frameRect.width < 1 || frameRect.height < 1 || frameW < 1 || frameH < 1) return null;
  const localX = clientX - frameRect.left;
  const localY = clientY - frameRect.top;
  if (localX < 0 || localY < 0 || localX > frameRect.width || localY > frameRect.height) {
    return null;
  }
  return {
    x: Math.min(frameW - 1, Math.max(0, (localX / frameRect.width) * frameW)),
    y: Math.min(frameH - 1, Math.max(0, (localY / frameRect.height) * frameH)),
  };
}

/** True when the fitted frame stays fully inside the container at 16:9 (within 1px). */
export function assertContained16x9(fit: FitRect, containerW: number, containerH: number): boolean {
  if (fit.width < 1 || fit.height < 1) return false;
  const ratio = fit.width / fit.height;
  const inside =
    fit.x >= -0.5 &&
    fit.y >= -0.5 &&
    fit.x + fit.width <= containerW + 0.5 &&
    fit.y + fit.height <= containerH + 0.5;
  return inside && Math.abs(ratio - 16 / 9) < 0.001;
}
