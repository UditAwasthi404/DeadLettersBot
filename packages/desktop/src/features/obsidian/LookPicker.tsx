import { LOOKS, type LookId, readStoredLook, writeLook } from "../../design/look-preference.ts";
import { applyNightMail } from "../../design/night-mail-preference.ts";
import { useEffect, useState } from "react";

export function LookPicker() {
  const [look, setLook] = useState<LookId>(() =>
    typeof document === "undefined" ? "obsidian" : readStoredLook(),
  );

  useEffect(() => {
    const sync = () => setLook(readStoredLook());
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  return (
    <div className="obs-look-picker" data-testid="look-picker">
      <p className="dlb-settings-hint">Look</p>
      <div className="obs-look-grid" role="radiogroup" aria-label="Window look">
        {LOOKS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="radio"
            aria-checked={look === item.id}
            className={`obs-look-card${look === item.id ? " is-active" : ""}`}
            onClick={() => {
              if (item.id === "night-mail") applyNightMail();
              writeLook(item.id);
              setLook(item.id);
            }}
          >
            <strong>{item.label}</strong>
            <span>{item.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
