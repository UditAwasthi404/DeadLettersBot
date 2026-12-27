export interface LogicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayGeometry {
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  scaleFactor: number;
}

/**
 * Convert CSS logical selection bounds `(selX, selY, selW, selH)` in virtual-desktop
 * DIP coordinates into physical pixel crop bounds on a captured display frame.
 *
 * Uses `Math.round((selX - display.bounds.x) * scaleFactor)` and clamps inside
 * the captured physical image so 125%, 150%, 200%, and negative-origin secondary
 * monitors crop pixel-accurately without throwing in `nativeImage.crop(...)`.
 */
export function logicalSelectionToPhysicalCrop(
  selection: LogicalRect,
  display: DisplayGeometry,
  imageSize: { width: number; height: number },
): LogicalRect {
  const scale =
    Number.isFinite(display.scaleFactor) && display.scaleFactor > 0 ? display.scaleFactor : 1;
  const imgW = Math.max(1, Math.floor(imageSize.width));
  const imgH = Math.max(1, Math.floor(imageSize.height));

  const normX = selection.width >= 0 ? selection.x : selection.x + selection.width;
  const normY = selection.height >= 0 ? selection.y : selection.y + selection.height;
  const normW = Math.abs(selection.width);
  const normH = Math.abs(selection.height);

  const rawX = Math.round((normX - display.bounds.x) * scale);
  const rawY = Math.round((normY - display.bounds.y) * scale);
  const rawW = Math.max(1, Math.round(normW * scale));
  const rawH = Math.max(1, Math.round(normH * scale));

  const x = Math.min(Math.max(0, rawX), imgW - 1);
  const y = Math.min(Math.max(0, rawY), imgH - 1);
  const width = Math.min(Math.max(1, rawW), imgW - x);
  const height = Math.min(Math.max(1, rawH), imgH - y);

  return { x, y, width, height };
}

export function formatPointAndChatPrompt(
  prompt: string,
  meta: { app?: string; title?: string },
): string {
  const appName = meta.app?.trim() || "Desktop";
  const windowTitle = meta.title?.trim() || "Active Screen";
  const body = prompt.trim() || "Inspect this selected screen region and help me with it.";
  return `[Point & Chat | App: ${appName} | Window: ${windowTitle}]\n${body}`;
}
