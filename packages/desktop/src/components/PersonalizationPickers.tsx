import {
  CHAT_BACKGROUNDS,
  COMPANION_MARKS,
  PALETTES,
  type ChatBackgroundId,
  type CompanionMarkId,
  type PaletteId,
} from "../design/personalization.ts";
import { useThemeMode } from "../theme.tsx";
import { CompanionMark } from "./CompanionMark.tsx";

export function PersonalizationPickers() {
  const {
    palette,
    setPalette,
    chatBackground,
    setChatBackground,
    companionMark,
    setCompanionMark,
  } = useThemeMode();

  return (
    <div className="persona-section">
      <div>
        <span className="persona-block-label">Color theme</span>
        <div className="persona-grid" role="listbox" aria-label="Color theme">
          {PALETTES.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={palette === option.id}
              className={`persona-tile${palette === option.id ? " is-active" : ""}`}
              onClick={() => setPalette(option.id as PaletteId)}
            >
              <span
                className="persona-tile-preview persona-tile-preview--swatches"
                style={{ ["--persona-swatch-accent" as string]: option.swatches[0] }}
              >
                <span style={{ background: option.swatches[0] }} />
                <span style={{ background: option.swatches[1] }} />
                <span style={{ background: option.swatches[2] }} />
              </span>
              <span className="persona-tile-label">{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className="persona-block-label">Chat background</span>
        <div className="persona-grid" role="listbox" aria-label="Chat background">
          {CHAT_BACKGROUNDS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={chatBackground === option.id}
              className={`persona-tile${chatBackground === option.id ? " is-active" : ""}`}
              onClick={() => setChatBackground(option.id as ChatBackgroundId)}
            >
              <span
                className="persona-tile-preview persona-tile-preview--wallpaper"
                data-preview={option.id}
              />
              <span className="persona-tile-label">{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div>
        <span className="persona-block-label">Companion icon</span>
        <div className="persona-grid" role="listbox" aria-label="Companion icon">
          {COMPANION_MARKS.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={companionMark === option.id}
              className={`persona-tile${companionMark === option.id ? " is-active" : ""}`}
              onClick={() => setCompanionMark(option.id as CompanionMarkId)}
            >
              <span className="persona-tile-preview persona-tile-preview--mark">
                <CompanionMark id={option.id} size={28} className="kitty-mark" />
              </span>
              <span className="persona-tile-label">{option.label}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
