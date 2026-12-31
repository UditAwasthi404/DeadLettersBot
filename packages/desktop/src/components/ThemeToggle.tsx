import { Moon, Sun } from "../design/icons/index.ts";
import { crossfadeTheme, useSlidingPill } from "../design/motion.ts";
import { useThemeMode, type ThemeMode } from "../theme.tsx";

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const { mode, source, setSource, specialEditionActive } = useThemeMode();
  const track = useSlidingPill(source);

  const select = (next: ThemeMode | "system") => {
    const resolved =
      next === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light"
        : next;
    if (resolved === mode) setSource(next);
    else crossfadeTheme(() => setSource(next));
  };

  return (
    <div className={`theme-toggle${withLabel ? " has-label" : ""}`} role="group" aria-label="Appearance">
      {withLabel && <span className="theme-toggle-label">Appearance</span>}
      <div className="theme-toggle-track" ref={track}>
        <button
          type="button"
          className={`theme-toggle-option${source === "light" ? " is-active" : ""}`}
          aria-pressed={source === "light"}
          title={
            specialEditionActive
              ? "Ultron Special Edition is dark-only"
              : "Light"
          }
          disabled={specialEditionActive}
          onClick={() => select("light")}
        >
          <Sun size={16} aria-hidden="true" />
          {withLabel && <span>Light</span>}
        </button>
        <button
          type="button"
          className={`theme-toggle-option${source === "dark" ? " is-active" : ""}`}
          aria-pressed={source === "dark"}
          title="Dark"
          onClick={() => select("dark")}
        >
          <Moon size={16} aria-hidden="true" />
          {withLabel && <span>Dark</span>}
        </button>
        <button
          type="button"
          className={`theme-toggle-option${source === "system" ? " is-active" : ""}`}
          aria-pressed={source === "system"}
          title={specialEditionActive ? "Ultron Special Edition is dark-only" : "Match the system theme"}
          disabled={specialEditionActive}
          onClick={() => select("system")}
        >
          {withLabel && <span>System</span>}
          {!withLabel && <span className="theme-toggle-system">Auto</span>}
        </button>
      </div>
    </div>
  );
}
