import { Button } from "@radix-ui/themes";
import { ArrowUpRight, Link2, ListChecks, Sparkles } from "lucide-react";
import { welcomeImageFor } from "../design/theme-rasters.ts";
import { useOptionalThemeMode } from "../theme.tsx";
import { AgentAvatar } from "./AgentAvatar.tsx";

const SUGGESTIONS = [
  { label: "What can you help me with?", Icon: Sparkles },
  { label: "Review my connected accounts", Icon: Link2 },
  { label: "Plan a recurring routine", Icon: ListChecks },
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
    <div className="welcome">
      <div className="welcome-hero">
        <img className={hero.rendered ? "is-rendered" : undefined} src={hero.src} alt="" />
        <span className="welcome-hero-glow" aria-hidden="true" />
        <AgentAvatar name={botName ?? "DeadLetterBot"} size="xl" />
      </div>
      <span className="welcome-eyebrow">
        <span className="welcome-eyebrow-dot" aria-hidden="true" />
        {botName ? `${botName} is ready` : "Let's go"}
      </span>
      <h1>{botName ? `Hey! Message ${botName}` : "What do you want to get done?"}</h1>
      <p>
        Pick a prompt or type your own. Your bot can browse, click, and handle the busywork — then
        check in when it needs you.
      </p>
      <div className="suggestion-row">
        {SUGGESTIONS.map(({ label, Icon }) => (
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
