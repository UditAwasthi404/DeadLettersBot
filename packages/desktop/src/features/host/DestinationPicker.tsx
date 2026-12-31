import { type KeyboardEvent, useId, useState } from "react";
import type { ComposerSurface } from "../../composer-suggest.ts";
import { Info } from "../../design/icons/index.ts";
import { useSlidingPill } from "../../design/motion.ts";
import {
  DESTINATION_CHOICES,
  type DestinationReadiness,
  type PlacementChoice,
  destinationUnavailableReason,
  placementFromSurface,
} from "./destination.ts";
import "./ownership.css";

export type DestinationPickerProps = DestinationReadiness & {
  value: ComposerSurface | PlacementChoice;
  onChange: (surface: ComposerSurface) => void;
  onPlacementChange?: (placement: PlacementChoice) => void;
  disabled?: boolean;
  compact?: boolean;
};

export function DestinationPicker({
  value,
  onChange,
  onPlacementChange,
  disabled = false,
  compact = false,
  hostReady,
  vmReady,
  cloudReady,
  hostUnavailableReason,
  vmUnavailableReason,
  cloudUnavailableReason,
}: DestinationPickerProps) {
  const id = useId();
  const placement =
    value === "host" || value === "vm" || value === "chat" ? placementFromSurface(value) : value;
  const track = useSlidingPill<HTMLFieldSetElement>(placement);
  const [inspected, setInspected] = useState<PlacementChoice | null>(null);
  const readiness = {
    hostReady,
    vmReady,
    cloudReady,
    hostUnavailableReason,
    vmUnavailableReason,
    cloudUnavailableReason,
  };
  const choices = DESTINATION_CHOICES.map((choice) => ({
    ...choice,
    reason: destinationUnavailableReason(choice.value, readiness),
  }));
  const selected = choices.find((choice) => choice.value === placement);
  const shown = choices.filter((choice) => {
    if (!choice.reason) return false;
    if (!compact) return true;
    return choice.value === (inspected ?? placement);
  });

  function moveFocus(event: KeyboardEvent<HTMLFieldSetElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const step = event.key === "ArrowRight" ? 1 : -1;
    buttons[(index + step + buttons.length) % buttons.length]?.focus();
  }

  return (
    <div className={`dlb-destination${compact ? " is-compact" : ""}`} data-testid="destination-picker">
      <fieldset ref={track} className="dlb-destination-choices" disabled={disabled} onKeyDown={moveFocus}>
        <legend className="dlb-host-sr">Destination</legend>
        {choices.map((choice) => {
          const unavailable = choice.reason !== null;
          const active = choice.value === placement;
          return (
            <button
              key={choice.value}
              type="button"
              className={[
                "dlb-destination-choice",
                active ? "is-selected" : "",
                unavailable ? "is-unavailable" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-pressed={active}
              aria-disabled={unavailable || undefined}
              aria-describedby={`${id}-${choice.value}`}
              title={choice.reason ?? `${choice.description} ${choice.privacy}`}
              data-destination={choice.value}
              onMouseEnter={() => setInspected(unavailable ? choice.value : null)}
              onMouseLeave={() => setInspected(null)}
              onFocus={() => setInspected(unavailable ? choice.value : null)}
              onBlur={() => setInspected(null)}
              onClick={() => {
                if (unavailable) {
                  setInspected(choice.value);
                  return;
                }
                onPlacementChange?.(choice.value);
                onChange(choice.surface);
              }}
            >
              {choice.label}
            </button>
          );
        })}
      </fieldset>
      {choices.map((choice) => (
        <span key={choice.value} id={`${id}-${choice.value}`} hidden>
          {choice.reason ? `Unavailable. ${choice.reason}` : `${choice.description} ${choice.privacy}`}
        </span>
      ))}
      {!compact && selected && !selected.reason ? (
        <p className="dlb-destination-note">
          {selected.description} {selected.privacy}
        </p>
      ) : null}
      {shown.length > 0 ? (
        <div className="dlb-destination-reasons">
          {shown.map((choice) => (
            <p key={choice.value} className="dlb-destination-reason">
              <Info size={14} aria-hidden="true" />
              <span>
                <strong>{choice.label} unavailable.</strong> {choice.reason}
              </span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
