import type { ComposerSuggestion } from "../composer-suggest.ts";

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
  if (!items.length) return null;
  return (
    <div className="composer-suggest" aria-label="Composer suggestions">
      {items.map((item, index) => (
        <button
          key={item.id}
          type="button"
          aria-current={index === selected ? "true" : undefined}
          className={index === selected ? "is-selected" : ""}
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
