import { botFur } from "../pet/kitty-color.ts";
import { useState } from "react";
import { Plus } from "../design/icons/index.ts";
import { AgentAvatar } from "./AgentAvatar.tsx";

export type RailBot = {
  id: string;
  name: string;
  role: string;
  running?: boolean;
  hostMaster?: boolean;
  controlling?: boolean;
  unread?: boolean;
  pinned?: boolean;
};

type BotRailProps = {
  /** Bots in display order. */
  bots: readonly RailBot[];
  selectedBotId: string;
  shortcutMod: string;
  canCreateBot: boolean;
  onSelectBot: (botId: string) => void;
  onNewBot: () => void;
  onReorder?: (fromId: string, toId: string) => void;
  /** Right-click or the context-menu key opens that bot's options. */
  onManageBot?: (botId: string) => void;
  /** Workspace shortcuts pinned to the end of the rail. */
  onOpenConnectors?: () => void;
  onOpenSettings?: () => void;
  activePage?: RailPage | null;
  canOpenConnectors?: boolean;
  /** Marks Settings, where the connection controls live. */
  offline?: boolean;
};

export type RailPage = "connectors" | "settings";

export function BotAvatar({
  botId,
  mood,
  name,
  size,
}: {
  name: string;
  botId: string;
  mood?: import("../pet/types.ts").PetMood;
  size?: "sm" | "md";
}) {
  return <AgentAvatar fur={botFur(botId)} name={name} size={size} mood={mood} />;
}

function describe(bot: RailBot): string {
  return [
    bot.name,
    bot.hostMaster ? "Master" : "",
    bot.controlling ? "On this PC" : bot.running ? "Working" : "",
    bot.unread ? "New activity" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Solid glyphs drawn on the same 32px grid and footprint as the bot marks. */
function RailGlyph({ page }: { page: RailPage }) {
  return (
    <svg
      className="bot-rail-glyph"
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="currentColor"
      aria-hidden="true"
    >
      {page === "settings" ? (
        <path
          fillRule="evenodd"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinejoin="round"
          d="M13.49 5.91L14.14 2.93A13.2 13.2 0 0 1 17.86 2.93L18.51 5.91A10.4 10.4 0 0 1 21.36 7.09L23.93 5.44A13.2 13.2 0 0 1 26.56 8.07L24.91 10.64A10.4 10.4 0 0 1 26.09 13.49L29.07 14.14A13.2 13.2 0 0 1 29.07 17.86L26.09 18.51A10.4 10.4 0 0 1 24.91 21.36L26.56 23.93A13.2 13.2 0 0 1 23.93 26.56L21.36 24.91A10.4 10.4 0 0 1 18.51 26.09L17.86 29.07A13.2 13.2 0 0 1 14.14 29.07L13.49 26.09A10.4 10.4 0 0 1 10.64 24.91L8.07 26.56A13.2 13.2 0 0 1 5.44 23.93L7.09 21.36A10.4 10.4 0 0 1 5.91 18.51L2.93 17.86A13.2 13.2 0 0 1 2.93 14.14L5.91 13.49A10.4 10.4 0 0 1 7.09 10.64L5.44 8.07A13.2 13.2 0 0 1 8.07 5.44L10.64 7.09A10.4 10.4 0 0 1 13.49 5.91ZM10.2 16a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0 -11.6 0Z"
        />
      ) : (
        <g transform="translate(16 16) rotate(45) scale(1.04) translate(-16 -16.2)">
          <rect x="9.6" y="1" width="3.8" height="10" rx="1.9" />
          <rect x="18.6" y="1" width="3.8" height="10" rx="1.9" />
          <path d="M7 10h18a2 2 0 0 1 2 2v2a11 11 0 0 1-8.8 10.8v4.5a2.2 2.2 0 0 1-4.4 0v-4.5A11 11 0 0 1 5 14v-2a2 2 0 0 1 2-2z" />
        </g>
      )}
    </svg>
  );
}

export function BotRail({
  bots,
  selectedBotId,
  shortcutMod,
  canCreateBot,
  onSelectBot,
  onNewBot,
  onReorder,
  onManageBot,
  onOpenConnectors,
  onOpenSettings,
  activePage = null,
  canOpenConnectors = true,
  offline = false,
}: BotRailProps) {
  const [dropTarget, setDropTarget] = useState("");
  const mod = shortcutMod === "⌘" ? "⌘" : "Ctrl+";

  return (
    <nav className="bot-rail has-initials" aria-label="Bots">
      <ul className="bot-rail-list">
        {bots.map((bot, index) => {
          const selected = !activePage && bot.id === selectedBotId;
          const label = describe(bot);
          const state = bot.controlling
            ? " is-controlling"
            : bot.running
              ? " is-running"
              : bot.unread
                ? " is-unread"
                : "";
          return (
            <li key={bot.id}>
              <button
                type="button"
                className={`bot-rail-item${selected ? " is-selected" : ""}${state}${dropTarget === bot.id ? " is-drop-target" : ""}`}
                aria-label={label}
                aria-current={selected ? "page" : undefined}
                title={index < 9 ? `${label} (${mod}${index + 1})` : label}
                onClick={() => onSelectBot(bot.id)}
                onContextMenu={(event) => {
                  if (!onManageBot) return;
                  event.preventDefault();
                  onManageBot(bot.id);
                }}
                draggable={Boolean(onReorder)}
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", bot.id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (!onReorder) return;
                  event.preventDefault();
                  setDropTarget(bot.id);
                }}
                onDragLeave={() => setDropTarget((current) => (current === bot.id ? "" : current))}
                onDragEnd={() => setDropTarget("")}
                onDrop={(event) => {
                  event.preventDefault();
                  setDropTarget("");
                  const from = event.dataTransfer.getData("text/plain");
                  if (from && from !== bot.id) onReorder?.(from, bot.id);
                }}
                onKeyDown={(event) => {
                  if (!onReorder || !event.altKey) return;
                  const step =
                    event.key === "ArrowUp" || event.key === "ArrowLeft"
                      ? -1
                      : event.key === "ArrowDown" || event.key === "ArrowRight"
                        ? 1
                        : 0;
                  const target = step ? bots[index + step] : undefined;
                  if (!target) return;
                  event.preventDefault();
                  onReorder(bot.id, target.id);
                }}
              >
                <BotAvatar botId={bot.id} name={bot.name} mood={bot.running ? "working" : undefined} />
                {bots.length > 1 ? (
                  <span className="bot-rail-initial" aria-hidden="true">
                    {Array.from(bot.name.trim())[0]?.toUpperCase() ?? "?"}
                  </span>
                ) : null}
                {state ? <i className="bot-rail-dot" aria-hidden="true" /> : null}
              </button>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className="bot-rail-item bot-rail-add"
            aria-label="Create a new bot"
            title={`New bot (${mod}N)`}
            disabled={!canCreateBot}
            onClick={onNewBot}
          >
            <Plus size={18} aria-hidden="true" />
          </button>
        </li>
      </ul>
      {onOpenConnectors || onOpenSettings ? (
        <div className="bot-rail-footer">
          {onOpenConnectors ? (
            <button
              type="button"
              className={`bot-rail-item bot-rail-page${activePage === "connectors" ? " is-selected" : ""}`}
              aria-label="Connectors"
              aria-current={activePage === "connectors" ? "page" : undefined}
              title="Connectors"
              disabled={!canOpenConnectors}
              onClick={onOpenConnectors}
            >
              <RailGlyph page="connectors" />
            </button>
          ) : null}
          {onOpenSettings ? (
            <button
              type="button"
              className={`bot-rail-item bot-rail-page${activePage === "settings" ? " is-selected" : ""}${offline ? " is-offline" : ""}`}
              aria-label={offline ? "Settings · Offline" : "Settings"}
              aria-current={activePage === "settings" ? "page" : undefined}
              title={`${offline ? "Settings · Offline" : "Settings"} (${mod},)`}
              onClick={onOpenSettings}
            >
              <RailGlyph page="settings" />
              {offline ? <i className="bot-rail-dot" aria-hidden="true" /> : null}
            </button>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
