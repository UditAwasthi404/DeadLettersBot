import { useCallback, useEffect, useState } from "react";
import { CraftedEmptyState } from "../empty/CraftedEmptyState.tsx";
import { ShimmerRows } from "../empty/ShimmerRows.tsx";

export type RoutineCard = {
  id: string;
  name: string;
  enabled: boolean;
  trigger?: { phrase?: string; schedule?: string };
  action?: { type: string; prompt?: string };
};

type HistoryRow = {
  id: string;
  status: string;
  startedAt: string;
  error?: string | null;
};

export function RoutinesPanel() {
  const [routines, setRoutines] = useState<RoutineCard[]>([]);
  const [phrase, setPhrase] = useState("every weekday at 9am");
  const [prompt, setPrompt] = useState("");
  const [preview, setPreview] = useState("");
  const [historyId, setHistoryId] = useState("");
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const rows = ((await window.agentOS.routines?.list()) ?? []) as RoutineCard[];
      setRoutines(Array.isArray(rows) ? rows : []);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function parsePhrase(value: string) {
    const parsed = (await window.agentOS.routines?.parseSchedule(value)) as
      | { ok?: boolean; summary?: string; error?: string }
      | undefined;
    setPreview(parsed?.ok ? (parsed.summary ?? value) : (parsed?.error ?? ""));
  }

  async function createRoutine() {
    try {
      await window.agentOS.routines?.save({
        name: prompt.trim() || phrase,
        schedulePhrase: phrase,
        prompt: prompt.trim() || phrase,
      });
      setPrompt("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function toggle(routine: RoutineCard) {
    await window.agentOS.routines?.update(routine.id, { enabled: !routine.enabled });
    await refresh();
  }

  async function showHistory(id: string) {
    const rows = ((await window.agentOS.routines?.history(id)) ?? []) as HistoryRow[];
    setHistoryId(id);
    setHistory(Array.isArray(rows) ? rows : []);
  }

  async function remove(id: string) {
    await window.agentOS.routines?.delete(id);
    if (historyId === id) {
      setHistoryId("");
      setHistory([]);
    }
    await refresh();
  }

  return (
    <section className="dlb-library-panel" data-testid="routines-panel">
      <header>
        <h3>Routines</h3>
        <p>Say when it should run, in plain English.</p>
      </header>
      <div className="dlb-soft-card">
        <label>
          Schedule
          <input
            aria-label="Routine schedule"
            value={phrase}
            onChange={(event) => {
              setPhrase(event.target.value);
              void parsePhrase(event.target.value);
            }}
          />
        </label>
        {preview ? <p className="dlb-kicker">{preview}</p> : null}
        <label>
          What should it do?
          <input
            aria-label="Routine prompt"
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Check the morning inbox"
          />
        </label>
        <button type="button" className="is-primary" onClick={() => void createRoutine()}>
          Create routine
        </button>
      </div>
      {error ? (
        <p className="onboarding-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <ShimmerRows label="Loading routines" /> : null}
      {!loading && !routines.length ? (
        <CraftedEmptyState
          title="No routines yet"
          description="Name a time in plain English and the bot will run it for you."
        />
      ) : null}
      {!loading
        ? routines.map((routine) => (
            <article className="dlb-soft-card" key={routine.id}>
              <h4>{routine.name}</h4>
              <p>{routine.trigger?.phrase || routine.trigger?.schedule || "Scheduled"}</p>
              <div className="dlb-card-actions">
                <button type="button" onClick={() => void toggle(routine)}>
                  {routine.enabled ? "Disable" : "Enable"}
                </button>
                <button type="button" onClick={() => void showHistory(routine.id)}>
                  Run history
                </button>
                <button type="button" className="is-danger" onClick={() => void remove(routine.id)}>
                  Delete
                </button>
              </div>
              {historyId === routine.id ? (
                <ul className="dlb-history">
                  {history.length ? (
                    history.map((row) => (
                      <li key={row.id}>
                        {row.status} · {new Date(row.startedAt).toLocaleString()}
                        {row.error ? ` · ${row.error}` : ""}
                      </li>
                    ))
                  ) : (
                    <li>No runs yet.</li>
                  )}
                </ul>
              ) : null}
            </article>
          ))
        : null}
    </section>
  );
}
