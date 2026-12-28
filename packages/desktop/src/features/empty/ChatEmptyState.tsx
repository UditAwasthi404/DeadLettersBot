export const CHAT_STARTER_PROMPTS = [
  "Organize my Downloads folder",
  "Check my system health",
  "Draft a quick note in Notepad",
  "Plan a quiet morning routine",
] as const;

type ChatEmptyStateProps = {
  botName?: string;
  disabled?: boolean;
  onPick: (prompt: string) => void;
};

export function ChatEmptyState({ botName, disabled = false, onPick }: ChatEmptyStateProps) {
  return (
    <div className={`dlb-chat-empty${disabled ? " is-offline" : ""}`} data-testid="chat-empty">
      <p className="dlb-chat-empty-kicker">
        {disabled ? "Workspace offline" : "Ready when you are"}
      </p>
      <h1>{disabled ? "Connect a workspace to begin" : "What should we take care of?"}</h1>
      <p>
        {disabled
          ? "Open the account menu and point this app at your gateway. Chat, files, and the computer show up once that connection is live."
          : botName
            ? `${botName} can tidy files, check this computer, and draft a note. Pick a starter or type your own.`
            : "Pick a starter or type your own. Your bot can browse, click, and handle the busywork."}
      </p>
      {disabled ? null : (
        <div className="dlb-starter-pills">
          {CHAT_STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="dlb-starter-pill"
              onClick={() => onPick(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
