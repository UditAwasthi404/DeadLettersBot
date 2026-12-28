import { type ReactNode, memo } from "react";

type TopBarProps = {
  className?: string;
  children: ReactNode;
};

function TopBarView({ className, children }: TopBarProps) {
  return (
    <header className={className} data-testid="top-bar">
      {children}
    </header>
  );
}

export const TopBar = memo(TopBarView);
