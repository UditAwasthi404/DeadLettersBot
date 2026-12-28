import { useCallback, useEffect, useState } from "react";
import { CraftedEmptyState } from "../empty/CraftedEmptyState.tsx";
import { ShimmerRows } from "../empty/ShimmerRows.tsx";

export type MemoryCard = {
  id: string;
  layer: "working" | "semantic" | "procedural";
  content: string;
  tags: string[];
  pinned: boolean;
};

const LAYERS: Array<MemoryCard["layer"]> = ["working", "semantic", "procedural"];

export function MemoryPanel() {
  const [layer, setLayer] = useState<MemoryCard["layer"] | "all">("all");
  const [rows, setRows] = useState<MemoryCard[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(
    async (next = layer) => {
      setLoading(true);
      try {
        const list = ((await window.agentOS.memory?.list(next === "all" ? undefined : next)) ??
          []) as MemoryCard[];
        setRows(Array.isArray(list) ? list : []);
        setError("");
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [layer],
  );

  useEffect(() => {
    void refresh(layer);
  }, [layer, refresh]);

  async function remove(id: string) {
    await window.agentOS.memory?.delete(id);
    await refresh();
  }

  return (
    <section className="dlb-library-panel" data-testid="memory-panel">
      <header>
        <h3>Memory</h3>
        <p>Facts and procedures DeadLettersBot keeps between tasks.</p>
      </header>
      <div className="dlb-layer-tabs" role="tablist" aria-label="Memory layers">
        <button
          type="button"
          role="tab"
          aria-selected={layer === "all"}
          className={layer === "all" ? "is-selected" : ""}
          onClick={() => setLayer("all")}
        >
          All
        </button>
        {LAYERS.map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={layer === value}
            className={layer === value ? "is-selected" : ""}
            onClick={() => setLayer(value)}
          >
            {value}
          </button>
        ))}
      </div>
      {error ? (
        <p className="onboarding-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <ShimmerRows label="Loading memory" /> : null}
      {!loading && !rows.length ? (
        <CraftedEmptyState
          title="Nothing stored here yet"
          description="Facts and procedures appear after a task, or when you save one yourself."
        />
      ) : null}
      {!loading
        ? rows.map((row) => (
            <article className="dlb-soft-card" key={row.id}>
              <p className="dlb-kicker">{row.layer}</p>
              <p>{row.content}</p>
              <div className="dlb-card-actions">
                <button type="button" className="is-danger" onClick={() => void remove(row.id)}>
                  Delete
                </button>
              </div>
            </article>
          ))
        : null}
    </section>
  );
}
