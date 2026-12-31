import { Palette, X } from "../../design/icons/index.ts";
import { updateNightMail } from "../../design/night-mail-preference.ts";
import { useNightMail } from "./use-night-mail.ts";

/** Opt-in invitation for profiles that predate Night Mail. */
export function NightMailOffer({ onPreview }: { onPreview: () => void }) {
  const { ready, preference, preview } = useNightMail();
  if (!ready || preview || preference.enabled || preference.install !== "existing") return null;
  if (preference.offerDismissed) return null;

  const dismiss = () => updateNightMail({ offerDismissed: true });

  return (
    <aside
      className="night-mail-offer"
      aria-label="Night Mail theme"
      data-testid="night-mail-offer"
    >
      <Palette size={16} aria-hidden="true" />
      <span>Night Mail is available to preview. Your current theme stays on.</span>
      <button
        type="button"
        className="night-mail-button"
        onClick={() => {
          dismiss();
          onPreview();
        }}
      >
        Preview Night Mail
      </button>
      <button
        type="button"
        className="night-mail-button is-icon"
        aria-label="Dismiss Night Mail offer"
        onClick={dismiss}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </aside>
  );
}
