import { Minus, PanelLeft, Search, Square, X } from "./design/icons/index.ts";
import { t } from "./i18n/index.ts";

export function WindowTitlebar({
  auth = false,
  collapsed,
  onToggleSidebar,
  onSearch,
  onError,
}: {
  auth?: boolean;
  collapsed?: boolean;
  onToggleSidebar?: () => void;
  onSearch: () => void;
  onError: (error: unknown) => void;
}) {
  const platform = window.agentOS?.platform;
  const modifier = platform === "darwin" ? "⌘" : "Ctrl+";
  const control = (action: "minimize" | "maximize" | "close") => {
    void window.agentOS?.windowControl?.(action).catch(onError);
  };
  return (
    <div className={auth ? "window-titlebar kitty-chrome is-auth" : "window-titlebar kitty-chrome"}>
      <div className="titlebar-leading">
        {onToggleSidebar ? (
        <button
          type="button"
          className="titlebar-button"
          aria-label={t("toggleSidebar")}
          aria-expanded={!collapsed}
          onClick={onToggleSidebar}
        >
          <PanelLeft aria-hidden="true" />
        </button>
        ) : null}
        <span className="titlebar-name">{t("appName")}</span>
      </div>
      <button
        type="button"
        className="titlebar-search"
        onClick={onSearch}
        aria-label={t("openSearch")}
      >
        <Search aria-hidden="true" />
        <span>{t("openSearch")}</span>
        <kbd>{modifier}K</kbd>
      </button>
      {platform && platform !== "darwin" && !window.agentOS.nativeCaption ? (
        <div className="titlebar-controls kitty-window-controls">
          <button
            type="button"
            className="titlebar-button kitty-win-btn"
            aria-label={t("minimize")}
            onClick={() => control("minimize")}
          >
            <Minus aria-hidden="true" />
          </button>
          <button
            type="button"
            className="titlebar-button kitty-win-btn"
            aria-label={t("maximize")}
            onClick={() => control("maximize")}
          >
            <Square aria-hidden="true" />
          </button>
          <button
            type="button"
            className="titlebar-button kitty-win-btn is-close"
            aria-label={t("closeWindow")}
            onClick={() => control("close")}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      ) : (
        <span />
      )}
    </div>
  );
}
