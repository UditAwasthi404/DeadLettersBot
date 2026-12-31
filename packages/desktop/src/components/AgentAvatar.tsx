import { LiveKitty } from "../pet/LiveKitty.tsx";
import type { PetMood } from "../pet/types.ts";
import { User, Wrench } from "../design/icons/index.ts";
export type AvatarKind = "agent" | "user" | "tool";

export function AgentAvatar({
  kind = "agent",
  size = "md",
  className,
  fur,
  mood,
}: {
  name?: string;
  kind?: AvatarKind;
  size?: "sm" | "md" | "xl";
  className?: string;
  fur?: string;
  mood?: PetMood;
}) {
  const markSize = size === "sm" ? 22 : size === "xl" ? 52 : 30;
  const iconSize = size === "sm" ? 12 : size === "xl" ? 28 : 15;

  return (
    <span
      className={`agent-avatar agent-avatar--${kind} agent-avatar--${size} tone-0${className ? ` ${className}` : ""}`}
      aria-hidden="true"
      data-mark={kind === "agent" ? "kitty-classic" : undefined}
    >
      {kind === "agent" ? (
        <LiveKitty fur={fur} mood={mood ?? "idle"} size={mood ? Math.round(markSize * 2.6) : markSize} />
      ) : kind === "user" ? (
        <User size={iconSize} />
      ) : (
        <Wrench size={iconSize} />
      )}
    </span>
  );
}
