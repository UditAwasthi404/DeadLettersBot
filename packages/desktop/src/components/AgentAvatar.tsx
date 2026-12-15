import { User, Wrench } from "../design/icons/index.ts";
import { COMPANION_MARKS, seededCompanionMark, type CompanionMarkId } from "../design/personalization.ts";
import { useOptionalThemeMode } from "../theme.tsx";
import { CompanionMark } from "./CompanionMark.tsx";

export type AvatarKind = "agent" | "user" | "tool";

function toneForMark(id: CompanionMarkId): 0 | 1 | 2 | 3 {
  const index = COMPANION_MARKS.findIndex((entry) => entry.id === id);
  return ((index >= 0 ? index : 0) % 4) as 0 | 1 | 2 | 3;
}

export function AgentAvatar({
  name,
  kind = "agent",
  size = "md",
  className,
  markId,
}: {
  name?: string;
  kind?: AvatarKind;
  size?: "sm" | "md" | "xl";
  className?: string;
  /** Override preferred mark (Settings picker / preview). */
  markId?: CompanionMarkId;
}) {
  const theme = useOptionalThemeMode();
  const resolvedMark: CompanionMarkId =
    markId ?? theme?.companionMark ?? seededCompanionMark(name ?? "agent");
  const tone = kind === "agent" ? toneForMark(resolvedMark) : 0;
  const markSize = size === "sm" ? 22 : size === "xl" ? 52 : 30;
  const iconSize = size === "sm" ? 12 : size === "xl" ? 28 : 15;

  return (
    <span
      className={`agent-avatar agent-avatar--${kind} agent-avatar--${size} tone-${tone}${className ? ` ${className}` : ""}`}
      aria-hidden="true"
      data-mark={kind === "agent" ? resolvedMark : undefined}
    >
      {kind === "agent" ? (
        <CompanionMark id={resolvedMark} size={markSize} className="kitty-mark" />
      ) : kind === "user" ? (
        <User size={iconSize} />
      ) : (
        <Wrench size={iconSize} />
      )}
    </span>
  );
}
