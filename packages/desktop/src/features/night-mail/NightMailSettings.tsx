import { useEffect, useId, useState } from "react";
import { useDisclosure } from "../../design/motion.ts";
import { PersonalizationPickers } from "../../components/PersonalizationPickers.tsx";
import { Moon, RefreshCw, Sun } from "../../design/icons/index.ts";
import {
  NIGHT_MAIL_INSPECTOR_MAX,
  NIGHT_MAIL_INSPECTOR_MIN,
  applyNightMail,
  cancelNightMailPreview,
  disableNightMail,
  resetNightMail,
  startNightMailPreview,
  updateNightMail,
} from "../../design/night-mail-preference.ts";
import { useOptionalThemeMode } from "../../theme.tsx";
import { NightMailPreview } from "./NightMailPreview.tsx";
import {
  type NightMailChoice,
  nightMailModeLabel,
  resolveNightMailChoice,
  useNightMail,
} from "./use-night-mail.ts";

const CHOICES: ReadonlyArray<{ value: NightMailChoice; label: string }> = [
  { value: "light", label: "Light/Paper" },
  { value: "dark", label: "Dark/Night Mail" },
  { value: "system", label: "System" },
];

export function NightMailSettings({
  showPersonalization = true,
}: { showPersonalization?: boolean }) {
  const theme = useOptionalThemeMode();
  const { preference, preview } = useNightMail();
  const id = useId();
  const current: NightMailChoice = theme?.source ?? "dark";
  const [draft, setDraft] = useState<NightMailChoice | null>(null);
  const [status, setStatus] = useState("");
  const [personalize, setPersonalize] = useState(false);
  const personalizeBody = useDisclosure(personalize);

  const choice = draft ?? current;
  const mode = resolveNightMailChoice(choice);
  const pending = !preference.enabled || choice !== current;
  const darkOnly = theme?.specialEditionActive === true;

  useEffect(() => () => cancelNightMailPreview(), []);

  function pick(next: NightMailChoice) {
    setDraft(next);
    setStatus("");
    if (preview) startNightMailPreview(resolveNightMailChoice(next));
  }

  function apply() {
    if (theme && choice !== current) theme.setSource(choice);
    applyNightMail();
    setDraft(null);
    setStatus(`${nightMailModeLabel(mode)} applied.`);
  }

  function cancel() {
    cancelNightMailPreview();
    setDraft(null);
    setStatus("Preview closed. Your theme is unchanged.");
  }

  function turnOff() {
    disableNightMail();
    setDraft(null);
    setStatus("Night Mail is off. Your brand theme is showing.");
  }

  function reset() {
    resetNightMail();
    setDraft(null);
    setStatus(
      "Night Mail defaults restored. Brand, wallpaper, companion and size settings were kept.",
    );
  }

  return (
    <section
      className="night-mail-settings"
      aria-labelledby={`${id}-title`}
      data-testid="night-mail-settings"
    >
      <h4 id={`${id}-title`} className="night-mail-settings-title">
        Night Mail theme
      </h4>
      <p className="night-mail-hint">
        {preference.enabled
          ? "Night Mail is on. Your brand, wallpaper and companion choices are kept."
          : "Preview Night Mail before you apply it. Your current theme stays until then."}
      </p>

      <fieldset className="night-mail-choices">
        <legend className="night-mail-sr">Night Mail mode to preview</legend>
        {CHOICES.map((option) => {
          const blocked = darkOnly && option.value !== "dark";
          return (
            <button
              key={option.value}
              type="button"
              className={`night-mail-choice${choice === option.value ? " is-selected" : ""}`}
              aria-pressed={choice === option.value}
              disabled={blocked}
              title={blocked ? "Ultron Special Edition is dark-only" : undefined}
              onClick={() => pick(option.value)}
            >
              {option.value === "light" ? <Sun size={14} aria-hidden="true" /> : null}
              {option.value === "dark" ? <Moon size={14} aria-hidden="true" /> : null}
              {option.label}
            </button>
          );
        })}
      </fieldset>

      <NightMailPreview mode={mode} />

      <div className="night-mail-actions">
        <button
          type="button"
          className="night-mail-button is-accent"
          disabled={!pending}
          onClick={apply}
        >
          Apply Night Mail
        </button>
        {preview ? (
          <button type="button" className="night-mail-button" onClick={cancel}>
            Cancel preview
          </button>
        ) : (
          <button
            type="button"
            className="night-mail-button"
            disabled={!pending}
            onClick={() => {
              startNightMailPreview(mode);
              setStatus(`Previewing ${nightMailModeLabel(mode)} in this window.`);
            }}
          >
            Try in this window
          </button>
        )}
        {!preview && draft !== null && draft !== current ? (
          <button type="button" className="night-mail-button" onClick={cancel}>
            Discard
          </button>
        ) : null}
        {preference.enabled && !preview ? (
          <button type="button" className="night-mail-button" onClick={turnOff}>
            Turn off Night Mail
          </button>
        ) : null}
      </div>

      {preference.enabled ? (
        <div className="night-mail-options">
          <label className="night-mail-option">
            <span>
              Inspector width{" "}
              <output className="night-mail-mono">{preference.inspectorWidth}px</output>
            </span>
            <input
              type="range"
              aria-label="Inspector width"
              min={NIGHT_MAIL_INSPECTOR_MIN}
              max={NIGHT_MAIL_INSPECTOR_MAX}
              step={8}
              value={preference.inspectorWidth}
              onChange={(event) => updateNightMail({ inspectorWidth: Number(event.target.value) })}
            />
          </label>
          <label className="night-mail-option is-inline">
            <input
              type="checkbox"
              checked={preference.signalLine}
              onChange={(event) => updateNightMail({ signalLine: event.target.checked })}
            />
            Show the signal line in the inspector
          </label>
        </div>
      ) : null}

      <div className="night-mail-actions">
        <button
          type="button"
          className="night-mail-button"
          aria-describedby={`${id}-reset`}
          onClick={reset}
        >
          <RefreshCw size={14} aria-hidden="true" />
          Reset Night Mail
        </button>
      </div>
      <p id={`${id}-reset`} className="night-mail-hint">
        Turns Night Mail on with its default inspector width and signal line. Brand, wallpaper,
        companion and size settings stay as they are.
      </p>

      <output className="night-mail-status" aria-live="polite">
        {status}
      </output>

      {showPersonalization && theme ? (
        <div className="night-mail-personalization">
          <button
            type="button"
            className="night-mail-button"
            aria-expanded={personalize}
            aria-controls={`${id}-personalize`}
            onClick={() => setPersonalize((open) => !open)}
          >
            Brand, wallpaper and companion
          </button>
          <div id={`${id}-personalize`} ref={personalizeBody.ref} hidden={!personalizeBody.mounted}>
            {personalizeBody.mounted ? (
              <>
                {preference.enabled ? (
                  <p className="night-mail-hint">
                    Night Mail supplies the colors while it is on. Brand, wallpaper and companion
                    choices still apply.
                  </p>
                ) : null}
                <PersonalizationPickers />
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
