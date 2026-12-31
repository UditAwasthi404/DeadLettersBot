import { useId, useState } from "react";
import { writeLook } from "../../design/look-preference.ts";
import { applyNightMail, disableNightMail } from "../../design/night-mail-preference.ts";
import { useOptionalThemeMode } from "../../theme.tsx";
import { NightMailPreview } from "../night-mail/NightMailPreview.tsx";
import {
  type NightMailChoice,
  nightMailModeLabel,
  resolveNightMailChoice,
  useNightMail,
} from "../night-mail/use-night-mail.ts";

const CHOICES: ReadonlyArray<{ value: NightMailChoice; label: string }> = [
  { value: "light", label: "Light/Paper" },
  { value: "dark", label: "Dark/Night Mail" },
  { value: "system", label: "System" },
];

/** Optional appearance choice for the onboarding dialog. */
export function OnboardingAppearance() {
  const theme = useOptionalThemeMode();
  const { ready, preference } = useNightMail();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<NightMailChoice | null>(null);
  if (!ready || !theme) return null;

  const choice = draft ?? theme.source;
  const mode = resolveNightMailChoice(choice);

  return (
    <section className="night-mail-onboarding" data-testid="onboarding-appearance">
      <button
        type="button"
        className="night-mail-button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen((value) => !value)}
      >
        Choose appearance
      </button>
      <div id={`${id}-body`} className="night-mail-onboarding-body" hidden={!open}>
        {open ? (
          <>
            <fieldset className="night-mail-choices">
              <legend className="night-mail-sr">Appearance to preview</legend>
              {CHOICES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`night-mail-choice${choice === option.value ? " is-selected" : ""}`}
                  aria-pressed={choice === option.value}
                  disabled={theme.specialEditionActive && option.value !== "dark"}
                  onClick={() => setDraft(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </fieldset>
            <NightMailPreview mode={mode} />
            <div className="night-mail-actions">
              <button
                type="button"
                className="night-mail-button is-accent"
                onClick={() => {
                  writeLook("obsidian");
                  setDraft(null);
                  setOpen(false);
                }}
              >
                Use Obsidian
              </button>
              <button
                type="button"
                className="night-mail-button is-accent"
                onClick={() => {
                  if (choice !== theme.source) theme.setSource(choice);
                  applyNightMail();
                  writeLook("night-mail");
                  setDraft(null);
                  setOpen(false);
                }}
              >
                Use {nightMailModeLabel(mode)}
              </button>
              {preference.enabled ? (
                <button
                  type="button"
                  className="night-mail-button"
                  onClick={() => {
                    disableNightMail();
                    writeLook("classic");
                    setDraft(null);
                    setOpen(false);
                  }}
                >
                  Use the classic theme
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
