import { type Ref, useId, useState } from "react";
import { Eye, FileText, Lock } from "../../design/icons/index.ts";
import { useDisclosure, useRetained } from "../../design/motion.ts";
import {
  type EvidenceRef,
  type EvidenceSelection,
  type EvidenceValue,
  type RedactedSourceRow,
  type SourceEvidence,
  evidenceStatus,
  evidenceUnavailableReason,
} from "./evidence.ts";
import "./ownership.css";

export type EvidenceLinksProps = {
  source?: SourceEvidence | null;
  draft?: EvidenceRef | null;
  draftLabel?: "View draft" | "Added to draft";
  /** Answer values the user can select to reveal their source row. */
  values?: readonly EvidenceValue[];
  /** Names the part of the result that could not be checked. */
  unresolved?: string;
  /** Clock used for expiresAt. Defaults to the current time. */
  now?: number;
  onViewSource?: (source: SourceEvidence) => void;
  onViewDraft?: (draft: EvidenceRef) => void;
  onSelectValue?: (selection: EvidenceSelection) => void;
};

function SourceRow({
  ref,
  id,
  row,
  highlight,
}: { ref?: Ref<HTMLDivElement>; id: string; row: RedactedSourceRow; highlight?: string }) {
  const cells = row.withheld ? [] : row.cells;
  return (
    <div ref={ref} id={id} className="dlb-evidence-row" data-testid="evidence-source-row">
      <p className="dlb-evidence-row-title">
        <Lock size={12} aria-hidden="true" />
        {row.label ? `Redacted source row · ${row.label}` : "Redacted source row"}
      </p>
      {cells.length > 0 ? (
        <dl className="dlb-evidence-cells">
          {cells.map((cell, index) => (
            <div
              key={`${cell.header}-${index}`}
              className={!cell.redacted && highlight === cell.value ? "is-highlighted" : undefined}
            >
              <dt>{cell.header}</dt>
              <dd>{cell.redacted ? "Redacted" : cell.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="dlb-evidence-note">This source row was withheld.</p>
      )}
    </div>
  );
}

export function EvidenceLinks({
  source,
  draft,
  draftLabel = "View draft",
  values = [],
  unresolved,
  now,
  onViewSource,
  onViewDraft,
  onSelectValue,
}: EvidenceLinksProps) {
  const rowId = useId();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const clock = now ?? Date.now();

  const sourceStatus = source ? evidenceStatus(source, clock) : null;
  const draftStatus = draft ? evidenceStatus(draft, clock) : null;
  const selections = values.map((value) => {
    const target = value.source ?? source ?? null;
    const status = target ? evidenceStatus(target, clock) : "unavailable";
    return { value, target, status, row: value.row ?? target?.row };
  });

  const openValue = selections.find((item) => `value:${item.value.id}` === openKey);
  const revealed =
    openValue && openValue.status === "available" && openValue.row
      ? { row: openValue.row, highlight: openValue.value.value }
      : openKey === "source" && source?.row && sourceStatus === "available"
        ? { row: source.row, highlight: undefined }
        : null;
  const body = useDisclosure(revealed !== null);
  const shown = useRetained(revealed);

  if (!source && !draft && values.length === 0 && !unresolved) return null;

  function toggle(key: string) {
    setOpenKey((current) => (current === key ? null : key));
  }

  return (
    <section className="dlb-evidence" data-testid="evidence-links" aria-label="Evidence">
      {selections.length > 0 ? (
        <div className="dlb-evidence-values">
          {selections.map(({ value, target, status, row }) => {
            const key = `value:${value.id}`;
            const name = value.label ? `${value.label} ${value.value}` : value.value;
            if (!target || status !== "available") {
              const reason = target
                ? evidenceUnavailableReason(target, status)
                : "This evidence is unavailable.";
              return (
                <span key={value.id} className="dlb-evidence-value is-unavailable" title={reason}>
                  {value.label ? <span className="dlb-evidence-label">{value.label}</span> : null}
                  <span>{value.value}</span>
                  <span className="dlb-evidence-label">Source unavailable</span>
                </span>
              );
            }
            const open = openKey === key && Boolean(row);
            return (
              <button
                key={value.id}
                type="button"
                className={`dlb-evidence-value${open ? " is-open" : ""}`}
                aria-label={`${name}, show source row`}
                aria-expanded={row ? open : undefined}
                aria-controls={open ? rowId : undefined}
                onClick={() => {
                  onSelectValue?.({ value, source: target, ...(row ? { row } : {}) });
                  if (row) toggle(key);
                }}
              >
                {value.label ? <span className="dlb-evidence-label">{value.label}</span> : null}
                <span>{value.value}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {source || draft ? (
        <div className="dlb-evidence-actions">
          {source && sourceStatus ? (
            sourceStatus === "available" ? (
              <button
                type="button"
                className="dlb-host-button"
                aria-expanded={source.row ? openKey === "source" : undefined}
                aria-controls={source.row && openKey === "source" ? rowId : undefined}
                onClick={() => {
                  onViewSource?.(source);
                  if (source.row) toggle("source");
                }}
              >
                <Eye size={14} aria-hidden="true" />
                View source
              </button>
            ) : (
              <span
                className="dlb-evidence-missing"
                title={evidenceUnavailableReason(source, sourceStatus)}
              >
                View source unavailable
              </span>
            )
          ) : null}
          {draft && draftStatus ? (
            draftStatus === "available" ? (
              <button
                type="button"
                className="dlb-host-button"
                onClick={() => onViewDraft?.(draft)}
              >
                <FileText size={14} aria-hidden="true" />
                {draftLabel}
              </button>
            ) : (
              <span
                className="dlb-evidence-missing"
                title={evidenceUnavailableReason(draft, draftStatus)}
              >
                {draftLabel === "View draft" ? "View draft unavailable" : "Draft unavailable"}
              </span>
            )
          ) : null}
        </div>
      ) : null}
      {body.mounted && shown ? (
        <SourceRow ref={body.ref} id={rowId} row={shown.row} highlight={shown.highlight} />
      ) : null}
      {unresolved ? <p className="dlb-evidence-note">{unresolved}</p> : null}
    </section>
  );
}
