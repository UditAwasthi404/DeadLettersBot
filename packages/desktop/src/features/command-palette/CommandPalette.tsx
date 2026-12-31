import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePresence } from "../../design/motion.ts";
import { t } from "../../i18n/index.ts";
import {
  type SearchableCommand,
  commandShortcutLabel,
  isCommandPaletteShortcut,
  searchCommands,
} from "./command-search.ts";

export type Command = SearchableCommand & { shortcut?: string; run: () => void };

type CommandPaletteProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: Command[];
  listenForShortcut?: boolean;
};

export function CommandPalette({
  open,
  onOpenChange,
  commands,
  listenForShortcut = true,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const matches = useMemo(() => searchCommands(commands, query), [commands, query]);
  const selected = Math.min(index, Math.max(0, matches.length - 1));
  const { mounted, closing } = usePresence(open);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    // Reopening mid-exit starts fresh.
    if (open) {
      setQuery("");
      setIndex(0);
    }
  }

  const choose = (command: Command) => {
    onOpenChange(false);
    command.run();
  };

  useEffect(() => {
    if (!listenForShortcut) return;
    const onKey = (event: KeyboardEvent) => {
      if (!isCommandPaletteShortcut(event)) return;
      event.preventDefault();
      onOpenChange(!openRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [listenForShortcut, onOpenChange]);

  useEffect(() => {
    if (mounted) return;
    setQuery("");
    setIndex(0);
  }, [mounted]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onOpenChange(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onOpenChange]);

  if (!mounted || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="dlb-command-overlay"
      data-testid="command-palette"
      data-closing={closing ? "" : undefined}
      inert={closing}
    >
      <button
        type="button"
        className="dlb-command-backdrop"
        aria-label="Close command palette"
        onClick={() => onOpenChange(false)}
      />
      <dialog
        className="dlb-command-panel"
        open
        aria-labelledby="dlb-command-title"
        aria-describedby="dlb-command-description"
      >
        <h2 id="dlb-command-title" className="dlb-command-sr">
          {t("commandTitle")}
        </h2>
        <p id="dlb-command-description" className="dlb-command-sr">
          {t("commandDescription")}
        </p>
        <div className="dlb-command-search">
          <input
            ref={inputRef}
            className="dlb-command-input"
            aria-label={t("openSearch")}
            aria-controls="dlb-command-options"
            aria-activedescendant={matches.length ? `dlb-command-option-${selected}` : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder={t("search")}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                if (!matches.length) return;
                const next =
                  (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) %
                  matches.length;
                setIndex(next);
                document
                  .getElementById(`dlb-command-option-${next}`)
                  ?.scrollIntoView?.({ block: "nearest" });
              } else if (event.key === "Enter" && matches[selected]) {
                event.preventDefault();
                choose(matches[selected]);
              }
            }}
          />
          <kbd className="dlb-command-shortcut">{commandShortcutLabel()}</kbd>
        </div>
        <div className="dlb-command-list" id="dlb-command-options" aria-label={t("commandTitle")}>
          {matches.map((command, itemIndex) => {
            const showGroup = itemIndex === 0 || matches[itemIndex - 1]?.group !== command.group;
            return (
              <Fragment key={command.id}>
                {showGroup ? (
                  <div className="dlb-command-section" role="presentation">
                    {command.group}
                  </div>
                ) : null}
                <button
                  type="button"
                  id={`dlb-command-option-${itemIndex}`}
                  className="dlb-command-option"
                  aria-current={selected === itemIndex ? "true" : undefined}
                  tabIndex={-1}
                  onPointerMove={() => setIndex(itemIndex)}
                  onClick={() => choose(command)}
                >
                  <span>{command.label}</span>
                  {command.shortcut ? <kbd>{command.shortcut}</kbd> : null}
                </button>
              </Fragment>
            );
          })}
        </div>
        {!matches.length ? (
          <p className="dlb-command-empty" aria-live="polite">
            {t("commandEmpty")}
          </p>
        ) : null}
        <p className="dlb-command-hint">
          <kbd>↑</kbd>
          <kbd>↓</kbd>
          <span>move</span>
          <kbd>Enter</kbd>
          <span>open</span>
          <kbd>Esc</kbd>
          <span>close</span>
        </p>
      </dialog>
    </div>,
    document.body,
  );
}
