import type { ReactNode } from "react";
import { LiveKitty } from "../pet/LiveKitty.tsx";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <section className="auth-gate kitty-auth" aria-label="Account">
      <div className="auth-stage">
        <div className="kitty-auth-brand">
          <LiveKitty size={76} mood="idle" />
          <span>DeadLetterBot</span>
        </div>
        {children}
      </div>
    </section>
  );
}
