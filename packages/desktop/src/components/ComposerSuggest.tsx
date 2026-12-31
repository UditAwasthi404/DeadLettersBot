import { useRef } from "react";
import type { ComposerSuggestion } from "../composer-suggest.ts";
import { usePresence } from "../design/motion.ts";

export function ComposerSuggest({
  items,
  selected,
  onChoose,
  onHover,
}: {
  items: readonly ComposerSuggestion[];
  selected: number;
  onChoose: (item: ComposerSuggestion) => void;
  onHover: (index: number) => void;
}) {
  const { mounted, closing } = usePresence(items.length > 0, 130);
  const last = useRef({ items, selected });
  if (items.length) last.current = { items, selected };
  if (!mounted) return null;
  const shown = last.current;
  return (
    <div
      className="composer-suggest"
      aria-label="Composer suggestions"
      data-closing={closing ? "" : undefined}
    >
      {shown.items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          aria-current={index === shown.selected ? "true" : undefined}
          className={index === shown.selected ? "is-selected" : ""}
          onMouseDown={(event) => event.preventDefault()}
          onMouseEnter={() => onHover(index)}
          onClick={() => onChoose(item)}
        >
          <strong>{item.label}</strong>
          <span>{item.hint}</span>
        </button>
      ))}
    </div>
  );
}
