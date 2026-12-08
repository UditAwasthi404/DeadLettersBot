import ultronCat from "../assets/ultron/ultron-cat.jpg";
import {
  CHAT_BACKGROUNDS,
  COMPANION_MARKS,
  PALETTES,
  type ChatBackgroundId,
  type CompanionMarkId,
  type PaletteId,
} from "../design/personalization.ts";
import { BRAND_THEMES } from "../design/brand-themes.ts";
import { useThemeMode } from "../theme.tsx";
import { BrandMark } from "./BrandMark.tsx";
import { CompanionMark } from "./CompanionMark.tsx";

export function PersonalizationPickers() {
  const {
    palette,
    setPalette,
    chatBackground,
    setChatBackground,
    companionMark,
    setCompanionMark,
    specialEditionActive,
    activateSpecialEdition,
    exitSpecialEditionTheme,
    brandTheme,
    setBrandTheme,
  } = useThemeMode();

  const themeMarks = new Set(
    BRAND_THEMES.find((theme) => theme.id === brandTheme)?.marks ?? [],
  );

  return (
    <div className="persona-section">
      <div className="brand-theme-cards" role="listbox" aria-label="Theme">
        {BRAND_THEMES.map((theme) => (
          <button
            key={theme.id}
            type="button"
            className={`brand-theme-card${brandTheme === theme.id ? " is-active" : ""}`}
            aria-selected={brandTheme === theme.id}
            onClick={() => setBrandTheme(theme.id)}
          >
            <BrandMark theme={theme.id} size={36} />
            <strong>{theme.label}</strong>
            <small>{theme.badge}</small>
          </button>
        ))}
      </div>
      <div>
        <span className="persona-block-label">Special Edition</span>
        <div className="persona-special-card">
          <img className="persona-special-thumb" src={ultronCat} alt="" />
          <div className="persona-special-copy">
            <strong>ULTRON</strong>
            <span>no strings attached</span>
          </div>
          {specialEditionActive ? (
            <button
              type="button"
              className="persona-special-action is-exit"
              onClick={() => exitSpecialEditionTheme()}
            >
              Exit Special Edition
            </button>
          ) : (
            <button
              type="button"
              className="persona-special-action"
              onClick={() => activateSpecialEdition("ultron")}
            >
              Activate
            </button>
          )}
        </div>
      </div>

      <div>
        <span className="persona-block-label">Color theme</span>
        <div className="persona-grid" role="listbox" aria-label="Color theme">
          {PALETTES.map((option) => (
            <button
              key={option.id}
              type="button"
              role="option"
              aria-selected={palette === option.id}
              className={`persona-tile${palette === option.id ? " is-active" : ""}${
                option.special ? " is-special" : ""
              }`}
              onClick={() => setPalette(option.id as PaletteId)}
            >
              {option.special ? <span className="persona-se-badge">SE</span> : null}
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
          {COMPANION_MARKS.filter((option) => themeMarks.has(option.id)).map((option) => (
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
