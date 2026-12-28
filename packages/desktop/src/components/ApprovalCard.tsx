import { ShieldAlert } from "../design/icons/index.ts";
import { useId } from "react";
import { Button } from "./Button.tsx";
import { Kbd } from "./Kbd.tsx";

export type ApprovalCardProps = {
  action: string;
  description?: string;
  onAllow: () => void;
  onDeny: () => void;
  pending?: boolean;
  decision?: "allowed" | "denied";
  className?: string;
  permissionLevel?: number;
  pro?: boolean;
};

export function ApprovalCard({
  action,
  description,
  onAllow,
  onDeny,
  pending = false,
  decision,
  className = "",
  permissionLevel = 2,
  pro = false,
}: ApprovalCardProps) {
  const id = useId();
  const disabled = pending || Boolean(decision);
  const secretPause = permissionLevel >= 3;
  const title = secretPause ? "Your turn" : "Approval required";
  return (
    <article
      tabIndex={0}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-action`}
      className={`aos-approval-card dlb-approval-card ${className}`}
      onKeyDown={(event) => {
        if (
          disabled ||
          event.repeat ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        if (!(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target))
          return;
        if (
          event.target.closest(
            "input, textarea, select, a, [contenteditable='true'], [role='combobox'], [role='menuitem'], [role='separator'], [role='radio'], [role='tab']",
          )
        )
          return;
        if (event.key === "Enter" && event.target.closest("button, [role='button']")) return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();
          onAllow();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onDeny();
        }
      }}
    >
      <div className="aos-card-title">
        <ShieldAlert aria-hidden="true" />
        <h3 id={`${id}-title`}>{title}</h3>
      </div>
      {description ? <p className="aos-field-hint">{description}</p> : null}
      {pro || secretPause ? (
        <pre id={`${id}-action`} className="aos-approval-action">
          {action}
        </pre>
      ) : (
        <p id={`${id}-action`}>{action}</p>
      )}
      {decision ? (
        <p role="status">{decision === "allowed" ? "Action allowed" : "Action denied"}</p>
      ) : (
        <>
          <p className="aos-field-hint">
            Focus this card: <Kbd>Enter</Kbd> {secretPause ? "continues" : "allows"}; <Kbd>Esc</Kbd>{" "}
            denies.
          </p>
          <div className="aos-inline">
            {secretPause ? null : (
              <Button variant="secondary" disabled={disabled} onClick={onDeny}>
                Deny
              </Button>
            )}
            <Button loading={pending} disabled={disabled} onClick={onAllow}>
              {secretPause ? "I've finished" : "Allow"}
            </Button>
          </div>
        </>
      )}
    </article>
  );
}
export default ApprovalCard;
