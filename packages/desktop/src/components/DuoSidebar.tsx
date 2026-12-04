import { Popover } from "@radix-ui/themes";
import { PanelLeft, Plus, Search, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { AgentAvatar } from "./AgentAvatar.tsx";

export type DuoSidebarNavItem = {
  id: string;
  label: string;
  tooltip: string;
  icon: ReactNode;
  disabled?: boolean;
  onClick: () => void;
};

export type DuoSidebarBot = {
  id: string;
  name: string;
  role: string;
  running?: boolean;
};

type DuoSidebarProps = {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  navItems: readonly DuoSidebarNavItem[];
  activeNavId: string;
  shortcutMod: string;
  bots: readonly DuoSidebarBot[];
  selectedBotId: string;
  botQuery: string;
  onBotQueryChange: (value: string) => void;
  onSelectBot: (botId: string) => void;
  onNewBot: () => void;
  onDeleteBot?: (botId: string) => void;
  canCreateBot: boolean;
  canDeleteBot?: boolean;
  accountName: string;
  connected: boolean;
  gatewayLabel: string;
  connectOpen: boolean;
  onConnectOpenChange: (open: boolean) => void;
  connectPanel: ReactNode;
};

type LibraryFilter = "agents" | "chats" | "running";

export function DuoSidebar({
  collapsed,
  onToggleCollapsed,
  navItems,
  activeNavId,
  shortcutMod,
  bots,
  selectedBotId,
  botQuery,
  onBotQueryChange,
  onSelectBot,
  onNewBot,
  onDeleteBot,
  canCreateBot,
  canDeleteBot = false,
  accountName,
  connected,
  gatewayLabel,
  connectOpen,
  onConnectOpenChange,
  connectPanel,
}: DuoSidebarProps) {
  const [filter, setFilter] = useState<LibraryFilter>("agents");
  const query = botQuery.trim().toLowerCase();
  let visibleBots = query
    ? bots.filter(
        (bot) => bot.name.toLowerCase().includes(query) || bot.role.toLowerCase().includes(query),
      )
    : [...bots];
  if (filter === "running") visibleBots = visibleBots.filter((bot) => bot.running);

  return (
    <aside className={`duo-sb${collapsed ? " is-collapsed" : ""}`} aria-label="Your Library">
      <div className="duo-sb-top">
        <div className="duo-sb-brand">
          <span className="duo-sb-mark" aria-hidden="true">
            A
          </span>
          {!collapsed && (
            <div className="duo-sb-brand-copy">
              <strong>Your Library</strong>
              <span>Agents & chats</span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="duo-sb-icon-btn"
          aria-label={collapsed ? "Expand library" : "Collapse library"}
          aria-pressed={collapsed}
          onClick={onToggleCollapsed}
        >
          <PanelLeft size={18} aria-hidden="true" />
        </button>
      </div>

      {!collapsed && (
        <div className="sp-chips" role="tablist" aria-label="Library filters">
          {(
            [
              ["agents", "Agents"],
              ["chats", "Chats"],
              ["running", "Running"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`sp-chip${filter === id ? " is-active" : ""}`}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <nav className="duo-sb-nav" aria-label="Pages">
        {navItems.map((item, index) => {
          const active = activeNavId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`duo-sb-nav-btn${active ? " is-active" : ""}`}
              aria-current={active ? "page" : undefined}
              disabled={item.disabled}
              title={`${item.tooltip} · ${shortcutMod}${index + 1}`}
              onClick={item.onClick}
            >
              <span className="duo-sb-nav-icon" aria-hidden="true">
                {item.icon}
              </span>
              {!collapsed && <span className="duo-sb-nav-label">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <div className="duo-sb-section">
        <div className="duo-sb-section-head">
          {!collapsed && <span className="sp-overline">Recents</span>}
          <button
            type="button"
            className="duo-sb-icon-btn"
            title="New bot (Ctrl+N)"
            aria-label="Create a new bot"
            disabled={!canCreateBot}
            onClick={onNewBot}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>

        {!collapsed && (
          <label className="duo-sb-search">
            <Search size={16} aria-hidden="true" />
            <input
              value={botQuery}
              onChange={(event) => onBotQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  onBotQueryChange("");
                  event.currentTarget.blur();
                }
              }}
              placeholder="Search in Your Library"
              aria-label="Search in Your Library"
            />
          </label>
        )}

        <div className="duo-sb-bots sp-scroll">
          {visibleBots.map((bot) => {
            const selected = bot.id === selectedBotId;
            return (
              <div key={bot.id} className={`duo-sb-bot-row${selected ? " is-selected" : ""}`}>
                <button
                  type="button"
                  className={`duo-sb-bot${selected ? " is-selected" : ""}${bot.running ? " is-running" : ""}`}
                  aria-pressed={selected}
                  aria-label={`${bot.name}, ${bot.role}`}
                  title={`${bot.name} · ${bot.role}`}
                  onClick={() => onSelectBot(bot.id)}
                >
                  <AgentAvatar name={bot.name} />
                  {!collapsed && (
                    <span className="duo-sb-bot-copy">
                      <strong className="duo-sb-bot-name">{bot.name}</strong>
                      <small className="duo-sb-bot-meta">
                        Agent · {bot.running ? "Running" : bot.role || "Idle"}
                      </small>
                    </span>
                  )}
                </button>
                {canDeleteBot && onDeleteBot && !collapsed && (
                  <button
                    type="button"
                    className="duo-sb-bot-delete sp-icon-btn"
                    aria-label={`Delete ${bot.name}`}
                    title={`Delete ${bot.name}`}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      onDeleteBot(bot.id);
                    }}
                  >
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
          {!bots.length && !collapsed && (
            <p className="duo-sb-empty">Connect to load your workspace bots.</p>
          )}
          {!!bots.length && !visibleBots.length && !collapsed && (
            <p className="duo-sb-empty">No bots match that filter.</p>
          )}
        </div>
      </div>

      <div className="duo-sb-footer">
        <Popover.Root open={connectOpen} onOpenChange={onConnectOpenChange}>
          <Popover.Trigger>
            <button
              type="button"
              className={`duo-sb-account${connected ? " is-online" : ""}`}
              aria-label={`Connection settings: ${connected ? "connected" : "not connected"} to ${gatewayLabel}`}
              title={`Connection settings · ${connected ? "Connected" : "Not connected"} · ${gatewayLabel}`}
            >
              <span className="duo-sb-account-avatar" aria-hidden="true">
                {(accountName || "You").slice(0, 2).toUpperCase()}
              </span>
              {!collapsed && (
                <span className="duo-sb-account-copy">
                  <strong>{connected ? "Connected" : "Not connected"}</strong>
                  <small>{gatewayLabel}</small>
                </span>
              )}
              <i className="duo-sb-account-dot" aria-hidden="true" />
            </button>
          </Popover.Trigger>
          <Popover.Content className="connect-popover" side="top" align="start" sideOffset={8}>
            {connectPanel}
          </Popover.Content>
        </Popover.Root>
      </div>
    </aside>
  );
}
