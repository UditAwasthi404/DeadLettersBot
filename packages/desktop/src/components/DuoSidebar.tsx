import { Popover } from "@radix-ui/themes";
import { PanelLeft, Plus, Search, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { AgentAvatar } from "./AgentAvatar.tsx";
import { ThemeToggle } from "./ThemeToggle.tsx";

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
  const query = botQuery.trim().toLowerCase();
  const visibleBots = query
    ? bots.filter(
        (bot) => bot.name.toLowerCase().includes(query) || bot.role.toLowerCase().includes(query),
      )
    : bots;

  return (
    <aside className={`duo-sb${collapsed ? " is-collapsed" : ""}`} aria-label="Workspace navigation">
      <div className="duo-sb-top">
        <div className="duo-sb-brand">
          <span className="duo-sb-mark" aria-hidden="true">
            A
          </span>
          {!collapsed && (
            <div className="duo-sb-brand-copy">
              <strong>AgentOS</strong>
              <span>Workspace</span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="duo-sb-icon-btn"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={collapsed}
          onClick={onToggleCollapsed}
        >
          <PanelLeft size={18} aria-hidden="true" />
        </button>
      </div>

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
          {!collapsed && (
            <span className="duo-sb-section-title">
              Bots
              {bots.length > 0 ? <em>{bots.length}</em> : null}
            </span>
          )}
          <button
            type="button"
            className="duo-sb-icon-btn duo-sb-icon-btn--accent"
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
              placeholder="Search bots"
              aria-label="Search bots"
            />
          </label>
        )}

        <div className="duo-sb-bots">
          {visibleBots.map((bot) => {
            const selected = bot.id === selectedBotId;
            return (
              <div
                key={bot.id}
                className={`duo-sb-bot-row${selected ? " is-selected" : ""}`}
              >
                <button
                  type="button"
                  className={`duo-sb-bot${selected ? " is-selected" : ""}`}
                  aria-pressed={selected}
                  aria-label={`${bot.name}, ${bot.role}`}
                  title={`${bot.name} · ${bot.role}`}
                  onClick={() => onSelectBot(bot.id)}
                >
                  <AgentAvatar name={bot.name} />
                  {!collapsed && (
                    <span className="duo-sb-bot-copy">
                      <strong>{bot.name}</strong>
                      <small>{bot.role}</small>
                    </span>
                  )}
                </button>
                {canDeleteBot && onDeleteBot && !collapsed && (
                  <button
                    type="button"
                    className="duo-sb-bot-delete"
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
            <p className="duo-sb-empty">No bots match that search.</p>
          )}
        </div>
      </div>

      <div className="duo-sb-footer">
        {!collapsed && <ThemeToggle withLabel />}
        {collapsed && <ThemeToggle />}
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
