import { PanelLeft } from "../../design/icons/index.ts";
import { useNightMail } from "./use-night-mail.ts";

/** Opens the compact navigation drawer below 960px. Hidden at wider sizes. */
export function NightMailNavToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: (open: boolean) => void;
}) {
  const { active } = useNightMail();
  if (!active) return null;
  return (
    <button
      type="button"
      className="night-mail-button is-icon night-mail-nav-toggle"
      aria-label={open ? "Close navigation" : "Open navigation"}
      aria-expanded={open}
      onClick={() => onToggle(!open)}
    >
      <PanelLeft size={16} aria-hidden="true" />
    </button>
  );
}
