import type { ReactNode } from "react";

type CraftedEmptyStateProps = {
  title: string;
  description: string;
  action?: ReactNode;
  compact?: boolean;
};

export function CraftedEmptyState({
  title,
  description,
  action,
  compact = false,
}: CraftedEmptyStateProps) {
  return (
    <div
      className={`dlb-crafted-empty${compact ? " dlb-crafted-empty--compact" : ""}`}
      data-testid="crafted-empty"
    >
      <strong>{title}</strong>
      <p>{description}</p>
      {action ? <div className="dlb-crafted-empty-action">{action}</div> : null}
    </div>
  );
}
