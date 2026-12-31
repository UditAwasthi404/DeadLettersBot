import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import type { ComposerSurface } from "../../composer-suggest.ts";
import {
  NIGHT_MAIL_INSPECTOR_MAX,
  NIGHT_MAIL_INSPECTOR_MIN,
  updateNightMail,
} from "../../design/night-mail-preference.ts";
import { useSlidingPill } from "../../design/motion.ts";
import { WorkingStrip, type WorkingStripOwner } from "../host/WorkingStrip.tsx";
import { destinationLabel } from "../host/destination.ts";
import { useNightMail } from "../night-mail/use-night-mail.ts";
import {
  type InspectorHighlight,
  InspectorScreen,
  type PcScreen,
  type VmScreen,
} from "./InspectorScreen.tsx";
import { type InspectorPro, InspectorSteps } from "./InspectorSteps.tsx";
import { INSPECTOR_TABS, type InspectorStep, type InspectorTab } from "./inspector-model.ts";

export type InspectorControl = {
  running: boolean;
  owner?: WorkingStripOwner;
  paused?: boolean;
  pausing?: boolean;
  action?: string;
  resumeBlockedReason?: string;
  onPause: () => void;
  onTakeOver: () => void;
  onResume: () => void;
  onStop: () => void;
};

export type InspectorTabsProps = {
  tab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  destination: ComposerSurface;
  control: InspectorControl;
  vm?: VmScreen;
  pc?: PcScreen;
  highlight?: InspectorHighlight;
  steps: readonly InspectorStep[];
  /** Shown above the step list, such as post-run suggestions. */
  stepsHeader?: ReactNode;
  files: ReactNode;
  pro?: InspectorPro;
};

function ResizeHandle({ width }: { width: number }) {
  const [dragging, setDragging] = useState(false);
  const start = useRef({ x: 0, width });

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    start.current = { x: event.clientX, width };
    setDragging(true);
    const move = (next: globalThis.PointerEvent) =>
      updateNightMail({ inspectorWidth: start.current.width + (start.current.x - next.clientX) });
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const delta = event.key === "ArrowLeft" ? 16 : event.key === "ArrowRight" ? -16 : 0;
    if (!delta) return;
    event.preventDefault();
    updateNightMail({ inspectorWidth: width + delta });
  }

  return (
    <div
      className={`night-mail-resize${dragging ? " is-dragging" : ""}`}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Resize inspector"
      aria-valuemin={NIGHT_MAIL_INSPECTOR_MIN}
      aria-valuemax={NIGHT_MAIL_INSPECTOR_MAX}
      aria-valuenow={width}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}

export function InspectorTabs({
  tab,
  onTabChange,
  destination,
  control,
  vm,
  pc,
  highlight,
  steps,
  stepsHeader,
  files,
  pro,
}: InspectorTabsProps) {
  const id = useId();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const nightMail = useNightMail();
  const track = useSlidingPill(tab);
  const owner = control.owner ?? "bot";
  const signal =
    control.running &&
    owner === "bot" &&
    !control.paused &&
    !control.pausing &&
    (!nightMail.active || nightMail.preference.signalLine);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = INSPECTOR_TABS.findIndex((item) => item.id === tab);
    const last = INSPECTOR_TABS.length - 1;
    let next = index;
    if (event.key === "ArrowRight") next = index === last ? 0 : index + 1;
    else if (event.key === "ArrowLeft") next = index === 0 ? last : index - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else return;
    event.preventDefault();
    const target = INSPECTOR_TABS[next];
    if (!target) return;
    onTabChange(target.id);
    tabs.current[next]?.focus();
  }

  const tabId = (value: InspectorTab) => `${id}-tab-${value}`;
  const panelId = (value: InspectorTab) => `${id}-panel-${value}`;

  return (
    <div className="inspector-tabs" data-testid="inspector-tabs" data-destination={destination}>
      {nightMail.active ? <ResizeHandle width={nightMail.preference.inspectorWidth} /> : null}

      <div className="inspector-control">
        {control.running ? (
          <WorkingStrip
            destination={destination}
            action={control.action}
            owner={owner}
            paused={control.paused}
            pausing={control.pausing}
            resumeBlockedReason={control.resumeBlockedReason}
            onPause={control.onPause}
            onTakeOver={control.onTakeOver}
            onResume={control.onResume}
            onStop={control.onStop}
          />
        ) : (
          <p className="inspector-destination">
            <span>Destination</span>
            <strong>{destinationLabel(destination)}</strong>
          </p>
        )}
      </div>

      <div
        ref={track}
        className="inspector-tablist"
        role="tablist"
        aria-label="Inspector"
        onKeyDown={onKeyDown}
      >
        {INSPECTOR_TABS.map((item, index) => {
          const selected = item.id === tab;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabs.current[index] = node;
              }}
              id={tabId(item.id)}
              type="button"
              role="tab"
              className={`inspector-tab${selected ? " is-active" : ""}`}
              aria-selected={selected}
              aria-controls={panelId(item.id)}
              tabIndex={selected ? 0 : -1}
              onClick={() => onTabChange(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="inspector-panels">
        {INSPECTOR_TABS.map((item) => {
          const selected = item.id === tab;
          // The VM stream stays mounted so switching tabs does not reconnect it.
          const mounted = selected || (item.id === "screen" && destination === "vm");
          return (
            <div
              key={item.id}
              id={panelId(item.id)}
              role="tabpanel"
              aria-labelledby={tabId(item.id)}
              className="inspector-panel"
              hidden={!selected}
            >
              {!mounted ? null : item.id === "screen" ? (
                <InspectorScreen
                  destination={destination}
                  vm={vm}
                  pc={pc}
                  action={control.action}
                  highlight={highlight}
                  signal={signal}
                />
              ) : item.id === "steps" ? (
                <>
                  {stepsHeader}
                  <InspectorSteps steps={steps} pro={pro} signal={signal} />
                </>
              ) : (
                files
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
