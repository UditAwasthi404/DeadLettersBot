import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "../../design/icons/index.ts";
import { PERMISSION_MODES, type PermissionMode, permissionModeChoice } from "./permission-mode.ts";

export function PermissionModePicker({
  value,
  disabled = false,
  busy = false,
  onChange,
}: {
  value: PermissionMode;
  disabled?: boolean;
  busy?: boolean;
  onChange: (mode: PermissionMode) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const current = permissionModeChoice(value);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="composer-permission" ref={rootRef}>
      <button
        type="button"
        className="composer-mode composer-permission-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Permission mode: ${current.label}`}
        title={current.hint}
        disabled={disabled || busy}
        onClick={() => setOpen((next) => !next)}
      >
        <span>{busy ? "Saving…" : current.label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div
          className="composer-permission-menu"
          id={menuId}
          role="menu"
          aria-label="Permission mode"
        >
          {PERMISSION_MODES.map((choice) => {
            const selected = choice.id === value;
            return (
              <button
                key={choice.id}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={selected ? "is-selected" : undefined}
                onClick={() => {
                  setOpen(false);
                  if (choice.id !== value) onChange(choice.id);
                }}
              >
                <span>
                  <strong>{choice.label}</strong>
                  <small>{choice.hint}</small>
                </span>
                {selected ? <Check size={14} aria-hidden="true" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
