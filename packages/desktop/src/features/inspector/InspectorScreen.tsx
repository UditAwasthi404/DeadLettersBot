import type { ReactNode } from "react";
import type { ComposerSurface } from "../../composer-suggest.ts";
import { Clock, Computer, EyeOff, Lock, MessageSquare } from "../../design/icons/index.ts";
import { type PcSnapshot, formatSnapshotTime, jpegDataUrl } from "./inspector-model.ts";

export type InspectorHighlight = {
  label: string;
  /** Percentages of the screen frame. */
  x: number;
  y: number;
  width: number;
  height: number;
};

export type VmScreen = {
  live: boolean;
  status?: string;
  stream?: ReactNode;
  onOpen?: () => void;
};

export type PcScreen = {
  snapshot?: PcSnapshot | null;
  status?: string;
  /** Hides the snapshot, for example during a sensitive handoff. */
  withheld?: boolean;
};

export type InspectorScreenProps = {
  destination: ComposerSurface;
  vm?: VmScreen;
  pc?: PcScreen;
  action?: string;
  highlight?: InspectorHighlight;
  signal?: boolean;
};

function Frame({
  children,
  action,
  highlight,
  signal,
}: {
  children: ReactNode;
  action?: string;
  highlight?: InspectorHighlight;
  signal?: boolean;
}) {
  return (
    <div className={`inspector-frame${signal ? " has-signal" : ""}`}>
      {signal && action ? (
        <p className="inspector-signal-source" data-testid="inspector-signal">
          {action}
        </p>
      ) : null}
      <div className="inspector-frame-media">
        {children}
        {highlight ? (
          <span
            className="inspector-highlight"
            role="img"
            aria-label={`Highlighted: ${highlight.label}`}
            style={{
              left: `${highlight.x}%`,
              top: `${highlight.y}%`,
              width: `${highlight.width}%`,
              height: `${highlight.height}%`,
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

export function InspectorScreen({
  destination,
  vm,
  pc,
  action,
  highlight,
  signal,
}: InspectorScreenProps) {
  if (destination === "vm") {
    return (
      <section className="inspector-screen" data-screen="vm" aria-label="VM screen">
        <header className="inspector-screen-head">
          <span className={`inspector-badge${vm?.live ? " is-live" : ""}`}>
            <Computer size={14} aria-hidden="true" />
            {vm?.live ? "Live VM stream" : "VM stream"}
          </span>
          {vm?.onOpen ? (
            <button type="button" className="night-mail-button" onClick={vm.onOpen}>
              Open VM
            </button>
          ) : null}
        </header>
        {vm?.stream ? (
          <Frame action={action} highlight={highlight} signal={signal}>
            {vm.stream}
          </Frame>
        ) : (
          <p className="inspector-empty">{vm?.status || "The VM stream is not showing here."}</p>
        )}
        {vm?.stream && vm.status ? <p className="inspector-meta">{vm.status}</p> : null}
      </section>
    );
  }

  if (destination === "host") {
    const snapshot = pc?.snapshot ?? null;
    const src = snapshot?.redacted ? jpegDataUrl(snapshot.image) : null;
    return (
      <section className="inspector-screen" data-screen="host" aria-label="This PC screen">
        <header className="inspector-screen-head">
          <span className="inspector-badge is-snapshot">
            <Lock size={14} aria-hidden="true" />
            Redacted PC snapshot
          </span>
          {snapshot && !pc?.withheld ? (
            <time className="inspector-time" dateTime={snapshot.capturedAt}>
              <Clock size={12} aria-hidden="true" />
              {formatSnapshotTime(snapshot.capturedAt)}
            </time>
          ) : null}
        </header>
        {pc?.withheld ? (
          <p className="inspector-empty">
            <EyeOff size={14} aria-hidden="true" />
            Snapshot hidden while you handle a sensitive step.
          </p>
        ) : snapshot && src ? (
          <Frame action={action} highlight={highlight} signal={signal}>
            <img
              className="inspector-snapshot"
              src={src}
              alt={`Redacted snapshot of this PC taken ${formatSnapshotTime(snapshot.capturedAt)}`}
            />
          </Frame>
        ) : (
          <p className="inspector-empty">
            {snapshot ? "This snapshot is unavailable." : "No PC snapshot yet."}
          </p>
        )}
        {snapshot?.label && !pc?.withheld ? (
          <p className="inspector-meta">{snapshot.label}</p>
        ) : null}
        {pc?.status ? <p className="inspector-meta">{pc.status}</p> : null}
      </section>
    );
  }

  return (
    <section className="inspector-screen" data-screen="chat" aria-label="Chat screen">
      <p className="inspector-empty">
        <MessageSquare size={14} aria-hidden="true" />
        Chat uses no screen. Choose VM or This PC to see one here.
      </p>
    </section>
  );
}
