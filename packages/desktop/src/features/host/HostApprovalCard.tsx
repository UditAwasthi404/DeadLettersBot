import { type ReactNode, useId } from "react";
import type { ComposerSurface } from "../../composer-suggest.ts";
import { Check, EyeOff, MousePointer2, ShieldAlert, X } from "../../design/icons/index.ts";
import { destinationLabel } from "./destination.ts";
import "./ownership.css";

export type HostApprovalCardProps = {
  action: string;
  destination: ComposerSurface;
  affectedItem: string;
  consequence?: string;
  /** Sensitive steps hide the preview and offer Take over. */
  sensitive?: boolean;
  preview?: ReactNode;
  /** A decision is being sent. */
  pending?: boolean;
  onAllowOnce: () => void;
  onDeny: () => void;
  onTakeOver?: () => void;
};

export function HostApprovalCard({
  action,
  destination,
  affectedItem,
  consequence,
  sensitive = false,
  preview,
  pending = false,
  onAllowOnce,
  onDeny,
  onTakeOver,
}: HostApprovalCardProps) {
  const titleId = useId();
  const handoff = sensitive && onTakeOver !== undefined;
  return (
    <section
      className="dlb-host-approval"
      data-testid="host-approval-card"
      aria-labelledby={titleId}
      aria-busy={pending || undefined}
    >
      <p id={titleId} className="dlb-host-approval-title">
        <ShieldAlert size={16} aria-hidden="true" />
        <span>{action}</span>
      </p>
      <dl className="dlb-host-approval-facts">
        <div>
          <dt>Destination</dt>
          <dd>{destinationLabel(destination)}</dd>
        </div>
        <div>
          <dt>Affected item</dt>
          <dd>{affectedItem}</dd>
        </div>
        {consequence ? (
          <div>
            <dt>Consequence</dt>
            <dd>{consequence}</dd>
          </div>
        ) : null}
      </dl>
      {sensitive ? (
        <p className="dlb-host-approval-hidden">
          <EyeOff size={14} aria-hidden="true" />
          Preview hidden for this sensitive step.
        </p>
      ) : preview ? (
        <div className="dlb-host-approval-preview">{preview}</div>
      ) : null}
      <div className="dlb-host-approval-actions">
        {handoff ? (
          <button
            type="button"
            className="dlb-host-button is-accent"
            disabled={pending}
            onClick={onTakeOver}
          >
            <MousePointer2 size={14} aria-hidden="true" />
            Take over
          </button>
        ) : (
          <button
            type="button"
            className="dlb-host-button is-accent"
            disabled={pending}
            onClick={onAllowOnce}
          >
            <Check size={14} aria-hidden="true" />
            Allow once
          </button>
        )}
        <button type="button" className="dlb-host-button" disabled={pending} onClick={onDeny}>
          <X size={14} aria-hidden="true" />
          Deny
        </button>
      </div>
    </section>
  );
}
