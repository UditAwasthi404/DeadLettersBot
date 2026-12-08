export type DragPoint = { x: number; y: number };
export type DragSize = { width: number; height: number };
export type DragBounds = DragPoint & DragSize;

/** Cursor offset relative to the window's top-left when a drag begins. */
export function dragOffset(cursor: DragPoint, windowOrigin: DragPoint): DragPoint {
  return {
    x: cursor.x - windowOrigin.x,
    y: cursor.y - windowOrigin.y,
  };
}

/**
 * Next integer window bounds for a main-process drag tick.
 * Returns null when the rounded position is unchanged so callers can skip setBounds.
 * Always reapplies the cached size so DPI/monitor changes cannot resize the pet mid-drag.
 */
export function nextDragBounds(
  cursor: DragPoint,
  offset: DragPoint,
  size: DragSize,
  previous: DragPoint | null,
): DragBounds | null {
  const x = Math.round(cursor.x - offset.x);
  const y = Math.round(cursor.y - offset.y);
  if (previous && previous.x === x && previous.y === y) return null;
  return {
    x,
    y,
    width: size.width,
    height: size.height,
  };
}
