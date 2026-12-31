/** Pure policy for host turns: VM deferral, evidence needs, decision limits and partial reports. */
import {
  type HostEvidenceKind,
  type HostEvidencePurpose,
  type HostEvidenceRequest,
  parseHostCapabilities,
  parseHostTelemetry,
} from "@agentos/shared";
import { redactSecrets } from "@agentos/tools";
import type { ToolLogEntry } from "./computer-mode.ts";
import { explicitTurnDestination, isHostReadAction } from "./decision-shadow.ts";
import { type HostModelPin, slowPinnedHostModel } from "./step-decision.ts";
import type { HostEvidenceNeed, HostRouteBlocker } from "./step-decision.ts";

type Row = Record<string, unknown>;

/** Matches the transport deadline in the runner. */
export const HOST_REQUEST_LIMIT_MS = 45_000;

/** Only a fresh user turn that explicitly names this PC may start without a VM. */
export function defersVmStartup(
  turn: { type: string; input: object } | undefined,
): boolean {
  if (turn?.type !== "user") return false;
  const input = turn.input as Row;
  if (input.skillId || input.resumeCheckpointBlobId || input.subagentId || input.routineRunId) {
    return false;
  }
  return explicitTurnDestination(input) === "host";
}

const VM_FILE_TOOLS = new Set([
  "ReadFile",
  "WriteFile",
  "AppendFile",
  "DeleteFile",
  "ListDirectory",
  "RunShell",
]);

export function needsVmFiles(tool: string): boolean {
  return VM_FILE_TOOLS.has(tool);
}

export function hostDecisionLimits(
  env: Record<string, string | undefined> = process.env,
  pin?: HostModelPin | null,
): {
  firstOutputMs?: number;
  idleMs?: number;
  totalMs?: number;
} {
  const read = (value: string | undefined) => {
    const ms = Number(value);
    return Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : undefined;
  };
  const slow = slowPinnedHostModel(pin);
  // grok-4.7 can stay silent until the action or tool call is complete. One synthetic
  // vision decision produced its first usable output at 36.9s, past a 25s cutoff.
  const firstOutputMs = read(env.AGENTOS_HOST_DECISION_FIRST_MS) ?? (slow ? 45_000 : undefined);
  const idleMs = read(env.AGENTOS_HOST_DECISION_IDLE_MS);
  const totalMs = read(env.AGENTOS_HOST_DECISION_TOTAL_MS) ?? (slow ? 45_000 : undefined);
  return {
    ...(firstOutputMs ? { firstOutputMs } : {}),
    ...(idleMs ? { idleMs } : {}),
    ...(totalMs ? { totalMs } : {}),
  };
}

/** Fast-lane calls use the pin's first-output limit and the action budget as the total. */
export function hostLaneDeadline(
  limits: { firstOutputMs?: number; idleMs?: number; totalMs?: number },
  actionMs: number,
): { firstOutputMs?: number; idleMs?: number; totalMs: number } {
  return {
    ...(limits.firstOutputMs ? { firstOutputMs: limits.firstOutputMs } : {}),
    ...(limits.idleMs ? { idleMs: limits.idleMs } : {}),
    totalMs: actionMs,
  };
}

const DRAFT_CUE = /\b(?:draft|append|appending|unsaved)\b|\b(?:add|put|insert)\b.{0,60}\b(?:end|bottom) of\b/i;
const TABLE_CUE = /\binvoices?\b/i;
const VISUAL_CUE =
  /\b(?:colou?rs?|chart|graph|image|picture|photo|icon|logo|drawing|diagram|map|layout|looks? like|visual(?:ly)?)\b/i;
const QUESTION_CUE =
  /\?|\b(?:tell|read|what|which|who|when|where|why|how|find|check|count|list|summari[sz]e|compare|report|show me|give me|is there|are there|whether)\b/i;

export function verificationNeed(prompt: string, screenText: string): HostEvidenceNeed {
  return VISUAL_CUE.test(prompt) || !screenText.trim()
    ? { purpose: "visual", required: ["pixels"] }
    : { purpose: "effect_check", required: ["text"] };
}

/** Advertised only to a desktop that can read one region. */
export const HOST_REGION_RULE =
  '- To recheck only the area around one control, call {action:"screenshot", mark:N} with a mark from the latest view. The rest of the screen comes back blank. Use a plain {action:"screenshot"} for the whole screen.';

export function hostRegionSupported(capabilities: readonly string[] | undefined): boolean {
  const caps = parseHostCapabilities(capabilities);
  return caps.includes("evidence_v1") && caps.includes("region_capture");
}

export interface HostRegionView {
  observationId: string;
  marks: { id: number; name: string }[];
}

const markName = (value: unknown) =>
  typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLowerCase() : "";

export function hostRegionView(result: Row): HostRegionView | null {
  if (typeof result.observationId !== "string" || !result.observationId || !Array.isArray(result.marks)) {
    return null;
  }
  const marks = (result.marks as (Row | null)[]).flatMap((mark) =>
    typeof mark?.id === "number" && Number.isInteger(mark.id) && mark.id >= 1 && mark.id <= 999
      ? [{ id: mark.id, name: markName(mark.name) }]
      : [],
  );
  return marks.length ? { observationId: result.observationId, marks } : null;
}

/** A planner screenshot that names one known mark. Anything unclear stays a full read. */
function regionMark(args: Row, view: HostRegionView): number | null {
  if (args.action !== "screenshot" || args.target || args.continuation || args.steps) return null;
  const name = markName(args.element);
  const hits =
    args.mark !== undefined
      ? view.marks.filter((mark) => mark.id === args.mark && (!name || mark.name === name))
      : name
        ? view.marks.filter((mark) => mark.name === name)
        : [];
  return hits.length === 1 ? (hits[0]?.id ?? null) : null;
}

export function hostEvidenceFor(input: {
  capabilities: readonly string[] | undefined;
  args: Row;
  /** The user's own request. Never screen text. */
  prompt: string;
  remainingMs: number;
  /** Evidence chosen by QuickHost. */
  quick?: HostEvidenceRequest | null;
  /** A workflow that reads draft and table evidence. */
  workflow?: boolean;
  /** Recovery, finish checks and explicit screenshots keep a full image. */
  full?: boolean;
  /** Reconciliation may need the whole field. */
  recovery?: boolean;
  /** The next decision is expected from a text-only path. */
  textConsumer?: boolean;
  /** The bound view a planner screenshot may narrow to one control. */
  regionView?: HostRegionView | null;
}): HostEvidenceRequest | null {
  const caps = parseHostCapabilities(input.capabilities);
  if (!caps.includes("evidence_v1")) return null;
  const semantic = caps.includes("semantic_read");
  const remainingMs = Math.max(1, Math.floor(Math.min(input.remainingMs, HOST_REQUEST_LIMIT_MS)));
  if (input.quick && !input.full && !input.recovery) {
    if (input.quick.attachment) return { ...input.quick, remainingMs };
    if (semantic) return { ...input.quick, remainingMs };
  }
  const action = typeof input.args.action === "string" ? input.args.action : "screenshot";
  const read = isHostReadAction(input.args);
  const extra: HostEvidenceKind[] = [];
  if (
    input.workflow ||
    input.recovery ||
    input.args.typeMode === "append" ||
    DRAFT_CUE.test(input.prompt)
  ) {
    extra.push("draft");
  }
  if (input.workflow || (read && TABLE_CUE.test(input.prompt))) extra.push("table");
  const visual = VISUAL_CUE.test(input.prompt);
  const purpose: HostEvidencePurpose = visual
    ? "visual"
    : action === "elements"
      ? "named_control"
      : action === "scroll" || action === "read_document"
        ? "pane"
        : read
          ? "visible_text"
          : "effect_check";
  const mark =
    input.regionView && caps.includes("region_capture") && !input.recovery && !input.workflow && extra.length === 0
      ? regionMark(input.args, input.regionView)
      : null;
  if (mark !== null) {
    return {
      purpose,
      required: ["controls", "text", "pixels"],
      attachment: true,
      remainingMs,
      region: { kind: "control", id: `mark-${mark}` },
    };
  }
  const omit =
    semantic && input.textConsumer === true && !input.full && !input.recovery && !visual && extra.length === 0;
  return {
    purpose,
    required: ["controls", "text", ...(visual ? (["pixels"] as const) : []), ...extra],
    attachment: !omit,
    remainingMs,
  };
}

/** What the latest desktop result says stands in the way of the next decision. */
export function hostResultBlocker(result: unknown): HostRouteBlocker | null {
  if (!result || typeof result !== "object") return null;
  const row = result as Row;
  const reason = parseHostTelemetry(row.telemetry)?.reason;
  if (reason === "target_ambiguous") return "ambiguous";
  if (reason === "target_incomplete") return "truncated";
  return row.pixelEvidence === "omitted" ? "missing_pixels" : null;
}

/** A reply that reports facts beyond the action itself needs a fresh capture. */
export function finishClaim(prompt: string, reply: string): "effect" | "generic" {
  return QUESTION_CUE.test(prompt) || reply.length > 240 ? "generic" : "effect";
}

function describe(args: Row): string {
  const target = args.element ?? args.target ?? args.key ?? args.direction ?? args.url ?? "";
  return redactSecrets(`${String(args.action ?? "action")} ${String(target)}`.trim())
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

/** Report for a decision that ran out of time. Confirmed and uncertain input stay separate. */
export function partialHostStop(log: readonly ToolLogEntry[]): string {
  const inputs = log.filter(
    (entry) => entry.name === "HostComputer" && !isHostReadAction((entry.args ?? {}) as Row),
  );
  const confirmed = inputs.filter((e) => e.ok && e.resultOk !== false && e.verified === true);
  const uncertain = inputs.filter((e) => !confirmed.includes(e));
  const list = (items: readonly ToolLogEntry[]) =>
    items
      .slice(-5)
      .map((e) => describe((e.args ?? {}) as Row))
      .join("; ");
  return [
    "I stopped because the model didn't respond in time. The task is unfinished.",
    confirmed.length ? `Confirmed: ${list(confirmed)}.` : "No action was confirmed.",
    uncertain.length ? `Not confirmed: ${list(uncertain)}. Check the screen before repeating it.` : "",
    "Ask me to continue, or choose another model.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
