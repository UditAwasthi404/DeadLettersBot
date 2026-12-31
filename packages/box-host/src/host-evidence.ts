import {
  type HostComputerResultFrame,
  type HostDesktopTelemetry,
  type ModelImage,
  parseHostEffect,
  parseHostIdentity,
  parseHostRevalidation,
  parseHostSources,
  parseHostTelemetry,
  parseObservation,
} from "@agentos/shared";
import { finishProbeIsFresh } from "./decision-shadow.ts";

type Payload = Record<string, unknown>;

/** A verifier sees one coherent capture, never text or pixels carried over from an earlier page. */
export function finishCapture(raw: unknown, previousId: string) {
  const row: Payload = raw && typeof raw === "object" ? raw as Payload : {};
  const image = row.image as Partial<ModelImage> | undefined;
  const pixels = image?.data && typeof image.data === "string" &&
    (image.mediaType === "image/png" || image.mediaType === "image/jpeg" || image.mediaType === "image/webp")
    ? { data: image.data, mediaType: image.mediaType } : null;
  const fresh = finishProbeIsFresh(row, Boolean(pixels), previousId);
  const observation = row.observation ? parseObservation(row.observation) : null;
  return {
    fresh,
    blocker: typeof row.blocker === "string" ? row.blocker : "",
    image: fresh ? pixels : null,
    text: fresh && typeof row.screenText === "string" ? row.screenText : "",
    window: fresh && typeof row.frontWindow === "string" ? row.frontWindow : "",
    id: fresh && typeof row.observationId === "string" ? row.observationId : "",
    coverage: fresh && observation?.ok ? observation.value.coverage.status : undefined,
  };
}

function failure(error: string): Payload {
  // A malformed ACK does not tell us whether the action reached the desktop.
  return { ok: false, verified: false, lostAck: true, error };
}

const OPTIONAL_EVIDENCE: Record<string, (value: unknown) => object | null> = {
  telemetry: parseHostTelemetry,
  effect: parseHostEffect,
  sources: parseHostSources,
  identity: parseHostIdentity,
  revalidated: parseHostRevalidation,
};

/** `reason` is the only open-ended string in telemetry, so a withheld result omits it. */
function contentFreeTelemetry(value: unknown): HostDesktopTelemetry | null {
  const parsed = parseHostTelemetry(value);
  if (!parsed) return null;
  const { reason: _reason, ...safe } = parsed;
  return safe;
}

/** Replace optional evidence with its parsed form. Invalid fields are dropped. */
function validateOptionalEvidence(payload: Payload, withheld: boolean): void {
  for (const [key, parse] of Object.entries(OPTIONAL_EVIDENCE)) {
    if (!(key in payload)) continue;
    const parsed = !withheld
      ? parse(payload[key])
      : key === "telemetry" ? contentFreeTelemetry(payload[key]) : null;
    if (parsed) payload[key] = parsed;
    else delete payload[key];
  }
}

/** Validate the desktop envelope before a result is put in Redis or shown to a model. */
export function hostResultPayload(frame: HostComputerResultFrame): Payload {
  if (!frame.result || typeof frame.result !== "object" || Array.isArray(frame.result)) {
    return failure("Empty host result. Inspect the destination before retrying.");
  }
  const raw = frame.result as Payload;
  const payload: Payload = { ...raw, ok: frame.ok === true && raw.ok !== false };
  const observationId = frame.observationId ?? raw.observationId;
  const revision = frame.taskRevision ?? raw.taskRevision;
  if (revision !== undefined) {
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
      (raw.taskRevision !== undefined && raw.taskRevision !== revision)) {
      return failure("Invalid host task revision.");
    }
    payload.taskRevision = revision;
  }
  if (observationId !== undefined) {
    if (typeof observationId !== "string" || !observationId.trim() ||
      (raw.observationId !== undefined && raw.observationId !== observationId)) {
      return failure("Mismatched host observation ID.");
    }
    payload.observationId = observationId;
  }
  if (frame.observation !== undefined || raw.observation !== undefined) {
    const parsed = parseObservation(frame.observation ?? raw.observation);
    if (!parsed.ok || parsed.value.runId !== frame.runId || parsed.value.surface !== "host" ||
      (observationId !== undefined && parsed.value.observationId !== observationId)) {
      return failure("Invalid or unrelated host observation.");
    }
    payload.observationId = parsed.value.observationId;
    payload.observation = parsed.value;
    if (parsed.value.sensitivity.level === "withheld") payload.skipScreenshot = true;
  }
  if (payload.skipScreenshot || payload.sensitiveGatePaused || payload.humanTakeoverRequired) {
    // Even nested draft text, completed steps and pending inputs can contain secrets.
    const telemetry = contentFreeTelemetry(payload.telemetry);
    return {
      ok: false, verified: false, skipScreenshot: true,
      sensitiveGatePaused: true,
      ...(payload.stopped === true ? { stopped: true } : {}),
      ...(payload.paused === true ? { paused: true } : {}),
      ...(payload.inputIssued === false ? { inputIssued: false } : {}),
      ...(["password", "2fa", "payment", "destructive"].includes(String(payload.sensitiveReason))
        ? { sensitiveReason: payload.sensitiveReason } : {}),
      ...(telemetry ? { telemetry } : {}),
      error: "Screen withheld. Return control and inspect the destination before continuing.",
    };
  }
  validateOptionalEvidence(payload, false);
  return payload;
}

/** Drop optional pixels before falling back to a bounded, parseable failure. */
export function encodeHostResult(frame: HostComputerResultFrame): string {
  const payload = hostResultPayload(frame);
  let encoded = JSON.stringify(payload);
  if (Buffer.byteLength(encoded) > 400_000) {
    delete payload.image;
    delete payload.thumbnail;
    payload.imageOmitted = true;
    encoded = JSON.stringify(payload);
  }
  return Buffer.byteLength(encoded) <= 400_000
    ? encoded
    : JSON.stringify(failure("Host result exceeded the transport limit. Inspect a smaller area."));
}

export function readHostResult(
  raw: string,
  machineId: string,
  taskRevision?: number,
): Payload {
  try {
    const payload = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return failure("Empty host result.");
    }
    if (taskRevision !== undefined && payload.taskRevision !== undefined &&
      payload.taskRevision !== taskRevision) {
      return failure("Host response belongs to a different task revision.");
    }
    if (payload.observation && payload.observation.machine?.id !== machineId) {
      return failure("Host response belongs to a different machine.");
    }
    validateOptionalEvidence(payload, Boolean(payload.skipScreenshot || payload.sensitiveGatePaused ||
      payload.humanTakeoverRequired || payload.observation?.sensitivity?.level === "withheld"));
    return payload;
  } catch {
    return failure("Host result was unreadable.");
  }
}
