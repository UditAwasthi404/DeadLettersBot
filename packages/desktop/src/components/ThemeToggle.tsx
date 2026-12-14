import { Moon, Sun } from "../design/icons/index.ts";
import { useThemeMode, type ThemeMode } from "../theme.tsx";

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const { mode, setMode, specialEditionActive } = useThemeMode();

  const select = (next: ThemeMode) => {
    setMode(next);
  };

  return (
    <div className={`theme-toggle${withLabel ? " has-label" : ""}`} role="group" aria-label="Appearance">
      {withLabel && <span className="theme-toggle-label">Appearance</span>}
      <div className="theme-toggle-track">
        <button
          type="button"
          className={`theme-toggle-option${mode === "light" ? " is-active" : ""}`}
          aria-pressed={mode === "light"}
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
          className={`theme-toggle-option${mode === "dark" ? " is-active" : ""}`}
          aria-pressed={mode === "dark"}
          title="Dark"
          onClick={() => select("dark")}
        >
          <Moon size={16} aria-hidden="true" />
          {withLabel && <span>Dark</span>}
        </button>
      </div>
    </div>
  );
}
