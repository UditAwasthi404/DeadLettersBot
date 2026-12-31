import { summarizeToolContent } from "../../chat-transcript.ts";
import type { PlanStep } from "../../components/PlanChecklist.tsx";
import type { HostLogUi } from "../../host-ui.ts";
import type { SourceEvidence } from "../host/evidence.ts";

export type InspectorTab = "screen" | "steps" | "files";

export const INSPECTOR_TABS: ReadonlyArray<{ id: InspectorTab; label: string }> = [
  { id: "screen", label: "Screen" },
  { id: "steps", label: "Steps" },
  { id: "files", label: "Files" },
];

export type PcSnapshot = {
  /** Base64 JPEG. */
  image: string;
  /** ISO timestamp of the capture. */
  capturedAt: string;
  /** Only images that passed redaction are shown. */
  redacted: boolean;
  label?: string;
};

export type InspectorStepState = "pending" | "running" | "done" | "failed" | "skipped" | "awaiting";

export type InspectorVerification = "verified" | "unverified" | "failed";

export type InspectorStep = {
  id: string;
  title: string;
  state: InspectorStepState;
  at?: string;
  durationMs?: number;
  evidence?: SourceEvidence;
  /** Base64 JPEG evidence. */
  image?: string;
  verification?: InspectorVerification;
  verificationNote?: string;
};

export type InspectorTranscriptItem = {
  id: string;
  role: "user" | "assistant" | "tool";
  content: string;
  toolName?: string;
  approval?: unknown;
  thumbnail?: string;
  createdAt?: string;
  durationMs?: number;
};

const BASE64 = /^[A-Za-z0-9+/=]+$/;

export function jpegDataUrl(image: string | undefined): string | null {
  return image && BASE64.test(image) ? `data:image/jpeg;base64,${image}` : null;
}

export function formatSnapshotTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown time";
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Newest host-log capture. Host captures are encoded from the redacted bitmap. */
export function latestPcSnapshot(log: readonly HostLogUi[]): PcSnapshot | null {
  let latest: HostLogUi | null = null;
  let latestAt = Number.NEGATIVE_INFINITY;
  for (const entry of log) {
    if (!jpegDataUrl(entry.thumbnail)) continue;
    const at = Date.parse(entry.at);
    if (Number.isNaN(at) || at <= latestAt) continue;
    latest = entry;
    latestAt = at;
  }
  if (!latest?.thumbnail) return null;
  return {
    image: latest.thumbnail,
    capturedAt: latest.at,
    redacted: true,
    label: latest.summary,
  };
}

function parseResult(content: string): Record<string, unknown> | null {
  const text = content.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function stepTitle(item: InspectorTranscriptItem): string {
  const title = summarizeToolContent(item.toolName, item.content).trim();
  if (!title || title.startsWith("{") || title.startsWith("[")) return "Completed a step";
  return title;
}

function fromTranscript(item: InspectorTranscriptItem): InspectorStep {
  const result = parseResult(item.content);
  const failed =
    result?.ok === false ||
    (typeof result?.error === "string" && result.error.length > 0) ||
    /"error"\s*:|did not finish|timed out/i.test(item.content);
  const verified = result?.verified === true;
  const image = jpegDataUrl(item.thumbnail) ? item.thumbnail : undefined;
  return {
    id: item.id,
    title: stepTitle(item),
    state: item.approval ? "awaiting" : failed ? "failed" : "done",
    at: item.createdAt,
    durationMs: item.durationMs,
    image,
    evidence: image ? { id: item.id, status: "available" } : undefined,
    verification: failed ? "failed" : verified ? "verified" : "unverified",
  };
}

const PLAN_STATE: Record<PlanStep["state"], InspectorStepState> = {
  pending: "pending",
  running: "running",
  completed: "done",
  failed: "failed",
  skipped: "skipped",
};

/** Steps of the latest turn, in plain language. */
export function inspectorSteps(
  items: readonly InspectorTranscriptItem[],
  options: { running?: boolean; plan?: readonly PlanStep[]; current?: string } = {},
): InspectorStep[] {
  let start = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (items[index]?.role === "user") {
      start = index + 1;
      break;
    }
  }
  const steps = items
    .slice(start)
    .filter((item) => item.role === "tool")
    .map(fromTranscript);

  if (!steps.length && options.plan?.length) {
    return options.plan.map((step) => ({
      id: step.id,
      title: step.title,
      state: PLAN_STATE[step.state],
      verification: step.state === "failed" ? "failed" : "unverified",
      verificationNote: step.detail,
    }));
  }

  if (options.running) {
    steps.push({
      id: "current-step",
      title: options.current?.trim() || "Working…",
      state: "running",
    });
  }
  return steps;
}
