import { Monitor, Moon, Mountain, Sun, Waves } from "lucide-react";
import type * as React from "react";
import { type ThemeMode, type UiTheme, useThemeMode } from "../theme.tsx";

const UI_OPTIONS: Array<{
  value: UiTheme;
  label: string;
  Icon: React.ComponentType<{ size?: number | string; className?: string }>;
}> = [
  { value: "minimal", label: "Minimal", Icon: Waves },
  { value: "contour", label: "Contour", Icon: Mountain },
];

const MODE_OPTIONS: Array<{
  value: ThemeMode;
  label: string;
  Icon: React.ComponentType<{ size?: number | string; className?: string }>;
}> = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "system", label: "System", Icon: Monitor },
  { value: "dark", label: "Dark", Icon: Moon },
];

export function ThemeToggle({
  withLabel = false,
  showMode = true,
}: {
  withLabel?: boolean;
  /** When false, only show Minimal / Contour (Settings cards handle detail). */
  showMode?: boolean;
}) {
  const { uiTheme, setUiTheme, mode, setMode } = useThemeMode();

  return (
    <div className={`theme-toggle${withLabel ? " theme-toggle--labelled" : ""}`}>
      {withLabel && <span className="theme-toggle-label">Theme</span>}
      <div className="theme-toggle-track" role="group" aria-label="UI theme">
        {UI_OPTIONS.map(({ value, label, Icon }) => {
          const active = uiTheme === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              aria-label={`${label} theme`}
              title={`${label} theme`}
              className={`theme-toggle-option${active ? " is-active" : ""}`}
              onClick={() => setUiTheme(value)}
            >
              <Icon size={14} className="theme-toggle-glyph" />
              {withLabel && <span>{label}</span>}
            </button>
          );
        })}
      </div>
      {showMode && uiTheme === "minimal" && (
        <div className="theme-toggle-track theme-toggle-track--mode" role="group" aria-label="Color mode">
          {MODE_OPTIONS.map(({ value, label, Icon }) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                aria-label={`${label} mode`}
                title={`${label} mode`}
                className={`theme-toggle-option${active ? " is-active" : ""}`}
                onClick={() => setMode(value)}
              >
                <Icon size={14} className="theme-toggle-glyph" />
                {withLabel && <span>{label}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
