import { Button } from "@radix-ui/themes";
import { ArrowUpRight, Link2, ListChecks, Search, Sparkles } from "../design/icons/index.ts";
import { welcomeImageFor } from "../design/theme-rasters.ts";
import { useOptionalThemeMode } from "../theme.tsx";
import { AgentAvatar } from "./AgentAvatar.tsx";

export const WELCOME_SUGGESTIONS = [
  { label: "What can you help me with?", Icon: Sparkles },
  { label: "Review my connected accounts", Icon: Link2 },
  { label: "Plan a recurring routine", Icon: ListChecks },
  { label: "Look something up", Icon: Search },
];

export function Welcome({
  botName,
  disabled,
  onPick,
}: {
  botName?: string;
  disabled: boolean;
  onPick: (suggestion: string) => void;
}) {
  const theme = useOptionalThemeMode();
  const hero = welcomeImageFor(theme?.brandTheme ?? "deadletter");
  return (
    <div className={`welcome${disabled ? " is-offline" : ""}`}>
      <div className="welcome-hero">
        <img className={hero.rendered ? "is-rendered" : undefined} src={hero.src} alt="" />
        <span className="welcome-hero-glow" aria-hidden="true" />
        <AgentAvatar name={botName ?? "Kitty"} size="xl" />
      </div>
      <span className="welcome-eyebrow">
        <span className="welcome-eyebrow-dot" aria-hidden="true" />
        {disabled ? "Workspace offline" : botName ? `${botName} is ready` : "Let's go"}
      </span>
      <h1>
        {disabled
          ? "Connect a workspace to begin"
          : botName
            ? `Hey! Message ${botName}`
            : "What do you want to get done?"}
      </h1>
      <p>
        {disabled
          ? "Open the account menu at the bottom of the library and point this app at your gateway. Agents, chats, and the computer show up once that connection is live."
          : "Pick a prompt or type your own. Your bot can browse, click, and handle the busywork — then check in when it needs you."}
      </p>
      {disabled ? null : (
        <p className="welcome-hint">
          Jump anywhere from the title bar search, or press <kbd>Ctrl</kbd> <kbd>K</kbd>.
        </p>
      )}
      <div className="suggestion-row">
        {WELCOME_SUGGESTIONS.map(({ label, Icon }) => (
          <Button
            key={label}
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => onPick(label)}
          >
            <Icon size={14} aria-hidden="true" />
            {label}
            <ArrowUpRight size={13} className="suggestion-arrow" aria-hidden="true" />
          </Button>
        ))}
      </div>
    </div>
  );
}
