import { CheckCircle2, Clock, Square } from "../../design/icons/index.ts";
import type { NightMailMode } from "../../design/night-mail-preference.ts";
import { nightMailModeLabel } from "./use-night-mail.ts";

/** Miniature of the Night Mail workspace. Purely illustrative. */
export function NightMailPreview({ mode }: { mode: NightMailMode }) {
  return (
    <figure
      className="night-mail-preview"
      data-night-mail-swatch={mode}
      data-testid="night-mail-preview"
    >
      <figcaption className="night-mail-preview-caption">
        Preview of {nightMailModeLabel(mode)}
      </figcaption>
      <div className="night-mail-preview-shell" aria-hidden="true">
        <div className="night-mail-preview-rail">
          <span className="night-mail-preview-brand">DeadLettersBot</span>
          <span className="night-mail-preview-row is-selected">Invoices</span>
          <span className="night-mail-preview-row">Files</span>
          <span className="night-mail-preview-row">Settings</span>
        </div>
        <div className="night-mail-preview-main">
          <span className="night-mail-preview-bubble">Find invoice INV-085</span>
          <span className="night-mail-preview-reply">Reading the invoice table.</span>
          <span className="night-mail-preview-strip">
            <span>This PC · Reading INV-085</span>
            <span className="night-mail-preview-stop">
              <Square size={8} fill="currentColor" />
              Stop
            </span>
          </span>
          <span className="night-mail-preview-composer">
            <span>What should I work on?</span>
            <span className="night-mail-preview-send" />
          </span>
        </div>
        <div className="night-mail-preview-inspector">
          <span className="night-mail-preview-tabs">
            <span className="is-selected">Screen</span>
            <span>Steps</span>
            <span>Files</span>
          </span>
          <span className="night-mail-preview-target">INV-085</span>
          <span className="night-mail-preview-state is-verified">
            <CheckCircle2 size={10} />
            Verified
          </span>
          <span className="night-mail-preview-state is-awaiting">
            <Clock size={10} />
            Awaiting you
          </span>
        </div>
      </div>
    </figure>
  );
}
