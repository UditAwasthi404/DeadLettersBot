import { type ReactNode, memo } from "react";
import { commandShortcutLabel } from "../command-palette/command-search.ts";

type TopBarProps = {
  className?: string;
  children: ReactNode;
  onOpenCommand?: () => void;
};

function TopBarView({ className, children, onOpenCommand }: TopBarProps) {
  return (
    <header className={className} data-testid="top-bar">
      {children}
      {onOpenCommand ? (
        <button
          type="button"
          className="dlb-command-pill"
          aria-label="Open command palette"
          title="Open command palette"
          onClick={onOpenCommand}
        >
          <span>Search</span>
          <kbd>{commandShortcutLabel()}</kbd>
        </button>
      ) : null}
    </header>
  );
}

export const TopBar = memo(TopBarView);
