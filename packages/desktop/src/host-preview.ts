/**
 * One-turn Preview. A preview request may read the screen.
 * It must not click, type, launch, run, or change the clipboard.
 */

const READ_ONLY = new Set(["screenshot", "elements", "windows", "wait", "read_document", "perceive"]);

export function previewEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AGENTOS_HOST_PREVIEW === "1";
}

export function previewBlocksRequest(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return true;
  const record = raw as Record<string, unknown>;
  if (record.action === "batch" && Array.isArray(record.actions)) {
    return record.actions.some((item) => previewBlocksRequest(item));
  }
  const action = typeof record.action === "string" ? record.action : "";
  return !READ_ONLY.has(action);
}

export interface PreviewPrediction {
  action: string;
  element?: string;
  target?: string;
  mark?: number;
}

export interface PreviewFrame {
  data: string;
  width: number;
  height: number;
  capturedAt: number;
}

export function previewPrediction(raw: unknown): PreviewPrediction {
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    action: typeof record.action === "string" ? record.action : "unknown",
    ...(typeof record.element === "string" ? { element: record.element } : {}),
    ...(typeof record.target === "string" ? { target: record.target } : {}),
    ...(typeof record.mark === "number" ? { mark: record.mark } : {}),
  };
}

/** A failed capture may show the last masked frame, marked stale. It never authorizes input. */
export function previewCaptureResult(
  captured: { ok: true; data: string; width: number; height: number } | { ok: false; error: string },
  previous: PreviewFrame | null,
  now = Date.now(),
): { frame: PreviewFrame | null; stale: boolean; error?: string } {
  if (captured.ok && captured.data) {
    return {
      frame: { data: captured.data, width: captured.width, height: captured.height, capturedAt: now },
      stale: false,
    };
  }
  if (previous) return { frame: previous, stale: true, error: captured.ok ? "masked preview is missing" : captured.error };
  return { frame: null, stale: false, error: captured.ok ? "masked preview is missing" : captured.error };
}
