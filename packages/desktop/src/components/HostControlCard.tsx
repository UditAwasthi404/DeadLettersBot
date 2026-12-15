import { HOST_CONFIRM_CATEGORIES, type HostLogUi, type HostUiState } from "../host-ui.ts";
import { AppButton } from "./AppButton";

export function HostControlCard({
  bots,
  state,
  statusLine,
  log,
  busy,
  onOptIn,
  onSpeed,
  onCategories,
  onMaster,
  onStop,
  onResume,
}: {
  bots: Array<{ id: string; name: string; hostMaster?: boolean }>;
  state: HostUiState | null;
  statusLine?: string;
  log: HostLogUi[];
  busy: boolean;
  onOptIn: (enabled: boolean) => void;
  onSpeed: (speed: HostUiState["mouseSpeed"]) => void;
  onCategories: (categories: string[]) => void;
  onMaster: (botId: string, hostMaster: boolean) => void;
  onStop: () => void;
  onResume: () => void;
}) {
  const phase = state?.phase ?? "off";
  const live = phase === "controlling" || phase === "paused";
  const categories = new Set(state?.confirmCategories ?? HOST_CONFIRM_CATEGORIES.map(([id]) => id));
  return (
    <article id="settings-host" className="memory-entry settings-card">
      <h3>This computer</h3>
      {statusLine ? (
        <output className="host-status-line">{statusLine}</output>
      ) : null}
      <p className="settings-copy">
        One master bot can see this screen and use the real mouse and keyboard in any app. It stays
        off until you turn it on. Stop it with {state?.shortcut ?? "Ctrl+Alt+Shift+K"}, by pressing
        Esc twice, or with the Stop button — even when DeadLetterBot is not the focused window.
      </p>
      <label className="skill-approval-toggle">
        <input
          type="checkbox"
          checked={state?.optedIn === true}
          disabled={busy || !state}
          onChange={(event) => onOptIn(event.target.checked)}
        />
        Control this computer
      </label>
      {live && (
        <p className="host-live-line">
          {phase === "paused" ? "Paused" : "Controlling this PC"}
          {state?.action ? ` — ${state.action}` : ""}
        </p>
      )}
      <div className="memory-actions">
        <AppButton type="button" disabled={!live} onClick={onStop}>
          Stop
        </AppButton>
        <AppButton type="button" disabled={phase !== "paused"} onClick={onResume}>
          Resume
        </AppButton>
      </div>
      <h4 className="host-subhead">Master bot</h4>
      <p className="settings-copy">
        Exactly one bot can be master. The others keep their own browser VM.
      </p>
      <div className="host-master-list">
        {bots.map((bot) => (
          <label key={bot.id} className="skill-approval-toggle">
            <input
              type="checkbox"
              checked={bot.hostMaster === true}
              disabled={busy}
              onChange={(event) => onMaster(bot.id, event.target.checked)}
            />
            {bot.name}
            {bot.hostMaster ? " · Master" : ""}
          </label>
        ))}
        {!bots.length && <p className="settings-copy">Create a bot before choosing a master.</p>}
      </div>
      <h4 className="host-subhead">Pointer speed</h4>
      <div className="memory-actions" aria-label="Pointer speed">
        {(["instant", "fast", "visible"] as const).map((speed) => (
          <AppButton
            key={speed}
            type="button"
            className={state?.mouseSpeed === speed ? "primary" : ""}
            disabled={!state}
            onClick={() => onSpeed(speed)}
          >
            {speed === "instant" ? "Instant" : speed === "fast" ? "Fast" : "Visible"}
          </AppButton>
        ))}
      </div>
      <h4 className="host-subhead">Ask before</h4>
      {HOST_CONFIRM_CATEGORIES.map(([id, label]) => (
        <label key={id} className="skill-approval-toggle">
          <input
            type="checkbox"
            checked={categories.has(id)}
            disabled={!state}
            onChange={(event) => {
              const next = new Set(categories);
              if (event.target.checked) next.add(id);
              else next.delete(id);
              onCategories([...next]);
            }}
          />
          {label}
        </label>
      ))}
      <h4 className="host-subhead">Action log</h4>
      {log.length === 0 ? (
        <p className="settings-copy">
          Host actions will show up here with the time and a thumbnail.
        </p>
      ) : (
        <ol className="host-log">
          {log.slice(0, 30).map((entry) => (
            <li key={entry.id}>
              {entry.thumbnail ? (
                <img src={`data:image/jpeg;base64,${entry.thumbnail}`} alt="" />
              ) : null}
              <div>
                <strong>{entry.ok ? entry.summary : `Failed: ${entry.summary}`}</strong>
                <small>
                  {new Date(entry.at).toLocaleString()} · {entry.action}
                </small>
              </div>
            </li>
          ))}
        </ol>
      )}
    </article>
  );
}
