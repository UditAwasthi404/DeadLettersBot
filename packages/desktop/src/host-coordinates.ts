/**
 * Per-model pointer profiles. Off unless AGENTOS_HOST_COORD_PROFILE=1.
 * Pixel models keep screenshot coordinates. A 0–1000 profile maps 1000 to the last pixel.
 */

export type CoordinateSpace = "pixels" | "normalized-1000";

export function coordinateProfileEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.AGENTOS_HOST_COORD_PROFILE === "1";
}

export function coordinateProfile(model: string, override?: string): CoordinateSpace {
  const chosen = (override ?? "").trim().toLowerCase();
  if (chosen === "normalized-1000" || chosen === "pixels") return chosen;
  return /gemini/i.test(model) ? "normalized-1000" : "pixels";
}

/** Apply a profile to one host step. Flag off leaves the step unchanged. */
export function applyCoordinateProfile<T extends { x?: number; y?: number; toX?: number; toY?: number }>(
  step: T,
  frame: { imageWidth: number; imageHeight: number } | null,
  model: string,
  env: Record<string, string | undefined> = process.env,
): T {
  if (!coordinateProfileEnabled(env) || !frame) return step;
  const space = coordinateProfile(model, env.AGENTOS_HOST_COORD_SPACE);
  if (space === "pixels") return step;
  const next = { ...step };
  if (step.x !== undefined) next.x = modelPointToPixels(step.x, 0, frame.imageWidth, frame.imageHeight, space).x;
  if (step.y !== undefined) next.y = modelPointToPixels(0, step.y, frame.imageWidth, frame.imageHeight, space).y;
  if (step.toX !== undefined) next.toX = modelPointToPixels(step.toX, 0, frame.imageWidth, frame.imageHeight, space).x;
  if (step.toY !== undefined) next.toY = modelPointToPixels(0, step.toY, frame.imageWidth, frame.imageHeight, space).y;
  return next;
}

export function applyCoordinateProfileToRequest(
  raw: unknown,
  frame: { imageWidth: number; imageHeight: number } | null,
  model: string,
  env: Record<string, string | undefined> = process.env,
): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.actions)) {
    return {
      ...record,
      actions: record.actions.map((item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? applyCoordinateProfile(item as { x?: number; y?: number; toX?: number; toY?: number }, frame, model, env)
          : item,
      ),
    };
  }
  return applyCoordinateProfile(record as { x?: number; y?: number; toX?: number; toY?: number }, frame, model, env);
}

/** Convert a model point into screenshot pixels. Out-of-range points stay rejected by the caller. */
export function modelPointToPixels(
  x: number,
  y: number,
  imageWidth: number,
  imageHeight: number,
  space: CoordinateSpace,
): { x: number; y: number } {
  if (space === "pixels") return { x, y };
  const lastX = Math.max(0, imageWidth - 1);
  const lastY = Math.max(0, imageHeight - 1);
  return {
    x: Math.round((x / 1000) * lastX),
    y: Math.round((y / 1000) * lastY),
  };
}
