export type EvidenceStatus = "available" | "expired" | "unavailable";

export type EvidenceRef = {
  /** Evidence or observation reference the renderer resolves. */
  id: string;
  status?: EvidenceStatus;
  /** Epoch milliseconds after which the evidence is treated as expired. */
  expiresAt?: number;
  /** Shown when the evidence cannot be opened. */
  reason?: string;
};

export type RedactedSourceCell = {
  header: string;
  /** Already redacted text. */
  value: string;
  /** Replaces the value with a redaction marker. */
  redacted?: boolean;
};

/** Source row that has already passed redaction. */
export type RedactedSourceRow = {
  id: string;
  label?: string;
  cells: readonly RedactedSourceCell[];
  withheld?: boolean;
};

export type SourceEvidence = EvidenceRef & {
  row?: RedactedSourceRow;
};

export type EvidenceValue = {
  id: string;
  /** The value as it appears in the answer, such as "$7". */
  value: string;
  /** Field name, such as "Balance". */
  label?: string;
  /** Defaults to the component's source. */
  source?: SourceEvidence;
  row?: RedactedSourceRow;
};

export type EvidenceSelection = {
  value: EvidenceValue;
  source: SourceEvidence;
  row?: RedactedSourceRow;
};

export function evidenceStatus(evidence: EvidenceRef, now: number = Date.now()): EvidenceStatus {
  if (evidence.status === "expired" || evidence.status === "unavailable") return evidence.status;
  if (!evidence.id.trim()) return "unavailable";
  if (evidence.expiresAt !== undefined && evidence.expiresAt <= now) return "expired";
  return "available";
}

export function evidenceUnavailableReason(evidence: EvidenceRef, status: EvidenceStatus): string {
  if (evidence.reason?.trim()) return evidence.reason.trim();
  return status === "expired" ? "This evidence has expired." : "This evidence is unavailable.";
}
