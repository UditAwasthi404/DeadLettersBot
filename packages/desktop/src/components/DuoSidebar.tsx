import { Popover } from "@radix-ui/themes";
import {
  ChevronDown,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "../design/icons/index.ts";
import { cloneElement, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import {
  type ConversationListItem,
  formatChatTimestamp,
  groupConversationsByBucket,
} from "../conversation-buckets.ts";
import { useOptionalThemeMode } from "../theme.tsx";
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

export type DuoSidebarConversation = ConversationListItem & {
  preview?: string;
};

type DuoSidebarProps = {
  collapsed: boolean;
  onToggleCollapsed: () => void;
  primaryNavItems: readonly DuoSidebarNavItem[];
  moreNavItems: readonly DuoSidebarNavItem[];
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
  conversations?: readonly DuoSidebarConversation[];
  selectedConversationId?: string;
  onSelectConversation?: (conversationId: string) => void;
  onNewChat?: () => void;
  onRenameConversation?: (conversationId: string, title: string) => void;
  onDeleteConversation?: (conversationId: string) => void;
  accountName: string;
  connected: boolean;
  gatewayLabel: string;
  connectOpen: boolean;
  onConnectOpenChange: (open: boolean) => void;
  connectPanel: ReactNode;
};

type LibraryFilter = "agents" | "chats" | "running";

function NavButton({
  item,
  active,
  collapsed,
  shortcutHint,
}: {
  item: DuoSidebarNavItem;
  active: boolean;
  collapsed: boolean;
  shortcutHint: string;
}) {
  return (
    <button
      type="button"
      className={`duo-sb-nav-btn${active ? " is-active" : ""}`}
      aria-current={active ? "page" : undefined}
      disabled={item.disabled}
      title={`${item.tooltip} · ${shortcutHint}`}
      onClick={item.onClick}
    >
      <span className="duo-sb-nav-icon" aria-hidden="true">
        {active && isValidElement(item.icon)
          ? cloneElement(item.icon as ReactElement<{ weight?: "regular" | "fill" }>, { weight: "fill" })
          : item.icon}
      </span>
      {!collapsed && <span className="duo-sb-nav-label">{item.label}</span>}
    </button>
  );
}

export function DuoSidebar({
  collapsed,
  onToggleCollapsed,
  primaryNavItems,
  moreNavItems,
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
  conversations = [],
  selectedConversationId = "",
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  accountName,
  connected,
  gatewayLabel,
  connectOpen,
  onConnectOpenChange,
  connectPanel,
}: DuoSidebarProps) {
  const [filter, setFilter] = useState<LibraryFilter>(
    activeNavId === "chat" ? "chats" : "agents",
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const theme = useOptionalThemeMode();
  const specialEdition = theme?.specialEditionActive ?? false;
  const query = botQuery.trim().toLowerCase();

  const moreActive = useMemo(
    () => moreNavItems.some((item) => item.id === activeNavId),
    [moreNavItems, activeNavId],
  );

  useEffect(() => {
    if (moreActive) setMoreOpen(true);
  }, [moreActive]);

  useEffect(() => {
    if (activeNavId === "chat") setFilter("chats");
  }, [activeNavId]);

  let visibleBots = query
    ? bots.filter(
        (bot) => bot.name.toLowerCase().includes(query) || bot.role.toLowerCase().includes(query),
      )
    : [...bots];
  if (filter === "running") visibleBots = visibleBots.filter((bot) => bot.running);

  const visibleConversations = useMemo(() => {
    if (!query) return [...conversations];
    return conversations.filter((row) => {
      const hay = `${row.title}\n${row.preview ?? ""}`.toLowerCase();
      return hay.includes(query);
    });
  }, [conversations, query]);

  const conversationGroups = useMemo(
    () => groupConversationsByBucket(visibleConversations),
    [visibleConversations],
  );

  const filterTrackRef = useRef<HTMLDivElement>(null);
  const [filterPill, setFilterPill] = useState({ x: 0, w: 0, moving: false });

  useLayoutEffect(() => {
    const track = filterTrackRef.current;
    const active = track?.querySelector<HTMLElement>(".duo-sb-filter.is-active");
    if (!track || !active) return;
    const next = { x: active.offsetLeft, w: active.offsetWidth };
    setFilterPill((prev) => ({
      ...next,
      moving: prev.w > 0 && Math.abs(prev.x - next.x) > 1,
    }));
    const timer = window.setTimeout(() => {
      setFilterPill((prev) => ({ ...prev, moving: false }));
    }, 280);
    return () => window.clearTimeout(timer);
  }, [filter, collapsed, bots.length, conversations.length]);

  const showChats = filter === "chats";
  const showAgents = filter === "agents" || filter === "running";
  const runningCount = bots.filter((bot) => bot.running).length;
  const filterTabs = [
    { id: "agents" as const, label: "Agents", count: bots.length },
    { id: "chats" as const, label: "Chats", count: conversations.length },
    { id: "running" as const, label: "Running", count: runningCount },
  ];

  return (
    <aside className={`duo-sb${collapsed ? " is-collapsed" : ""}`} aria-label="Your Library">
      <div className="duo-sb-top">
        <div className="duo-sb-brand">
          <span className="duo-sb-mark" aria-hidden="true">
            K
          </span>
          {!collapsed && (
            <div className="duo-sb-brand-copy">
              <strong>
                DeadLetterBot
                {specialEdition ? (
                  <span className="duo-sb-special-badge">Special Edition</span>
                ) : null}
              </strong>
              <span>Library</span>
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

      <nav className="duo-sb-nav" aria-label="Pages">
        {primaryNavItems.map((item, index) => (
          <NavButton
            key={item.id}
            item={item}
            active={activeNavId === item.id}
            collapsed={collapsed}
            shortcutHint={`${shortcutMod}${index + 1}`}
          />
        ))}

        {moreNavItems.length > 0 && (
          <div className={`duo-sb-more${moreOpen || moreActive ? " is-open" : ""}`}>
            <button
              type="button"
              className={`duo-sb-nav-btn duo-sb-more-toggle${moreActive && !moreOpen ? " is-active" : ""}`}
              aria-expanded={moreOpen}
              title="More"
              onClick={() => setMoreOpen((value) => !value)}
            >
              <span className="duo-sb-nav-icon" aria-hidden="true">
                <MoreHorizontal className="glyph" />
              </span>
              {!collapsed && <span className="duo-sb-nav-label">More</span>}
              {!collapsed && (
                <ChevronDown
                  className={`duo-sb-more-chevron${moreOpen ? " is-open" : ""}`}
                  size={16}
                  aria-hidden="true"
                />
              )}
            </button>
            <div className={`duo-sb-more-panel${moreOpen ? " is-open" : ""}`} aria-hidden={!moreOpen}>
              <div className="duo-sb-more-inner">
                {moreNavItems.map((item, index) => (
                  <NavButton
                    key={item.id}
                    item={item}
                    active={activeNavId === item.id}
                    collapsed={collapsed}
                    shortcutHint={`${shortcutMod}${primaryNavItems.length + index + 1}`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </nav>

      {!collapsed && (
        <div className="duo-sb-filters" role="tablist" aria-label="Library filters" ref={filterTrackRef}>
          <span
            className={`duo-sb-filter-pill${filterPill.moving ? " is-moving" : ""}`}
            style={{ transform: `translateX(${filterPill.x}px)`, width: filterPill.w || undefined }}
            aria-hidden="true"
          />
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              className={`duo-sb-filter${filter === tab.id ? " is-active" : ""}`}
              onClick={() => setFilter(tab.id)}
            >
              <span className="duo-sb-filter-label">{tab.label}</span>
              <span className="duo-sb-filter-count">{tab.count}</span>
            </button>
          ))}
        </div>
      )}

      {showChats && (
        <div className="duo-sb-section">
          <div className="duo-sb-section-head">
            {!collapsed && <span className="sp-overline">Chats</span>}
            <button
              type="button"
              className="duo-sb-icon-btn"
              title="New chat"
              aria-label="New chat"
              disabled={!selectedBotId || !onNewChat}
              onClick={() => onNewChat?.()}
            >
              <MessageSquarePlus size={16} aria-hidden="true" />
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
                placeholder="Search chats"
                aria-label="Search chats"
              />
            </label>
          )}

          <div className="duo-sb-bots duo-sb-chats sp-scroll">
            {conversationGroups.map((group) => (
              <div key={group.id} className="duo-sb-chat-group">
                {!collapsed && <div className="duo-sb-chat-group-label">{group.label}</div>}
                {group.items.map((chat) => {
                  const selected = chat.id === selectedConversationId;
                  return (
                    <div
                      key={chat.id}
                      className={`duo-sb-bot-row duo-sb-chat-row${selected ? " is-selected" : ""}`}
                    >
                      <button
                        type="button"
                        className={`duo-sb-bot duo-sb-chat${selected ? " is-selected" : ""}`}
                        aria-pressed={selected}
                        aria-label={chat.title}
                        title={chat.title}
                        onClick={() => onSelectConversation?.(chat.id)}
                      >
                        {!collapsed && (
                          <span className="duo-sb-bot-copy">
                            <span className="duo-sb-bot-title-row">
                              <strong className="duo-sb-bot-name">{chat.title || "New chat"}</strong>
                              <time className="duo-sb-bot-time" dateTime={chat.updatedAt}>
                                {formatChatTimestamp(chat.updatedAt)}
                              </time>
                            </span>
                            {chat.preview ? (
                              <small className="duo-sb-bot-meta">{chat.preview}</small>
                            ) : null}
                          </span>
                        )}
                      </button>
                      {!collapsed && (onRenameConversation || onDeleteConversation) && (
                        <Popover.Root
                          open={menuOpenId === chat.id}
                          onOpenChange={(open) => setMenuOpenId(open ? chat.id : null)}
                        >
                          <Popover.Trigger>
                            <button
                              type="button"
                              className="duo-sb-bot-delete sp-icon-btn"
                              aria-label={`Chat options for ${chat.title}`}
                              title="Chat options"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                              }}
                            >
                              <MoreHorizontal size={15} aria-hidden="true" />
                            </button>
                          </Popover.Trigger>
                          <Popover.Content
                            className="duo-sb-chat-menu"
                            side="right"
                            align="start"
                            sideOffset={6}
                          >
                            {onRenameConversation && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  const next = window.prompt("Rename chat", chat.title);
                                  if (next && next.trim())
                                    onRenameConversation(chat.id, next.trim());
                                }}
                              >
                                <Pencil size={14} aria-hidden="true" />
                                Rename
                              </button>
                            )}
                            {onDeleteConversation && (
                              <button
                                type="button"
                                className="is-danger"
                                onClick={() => {
                                  setMenuOpenId(null);
                                  onDeleteConversation(chat.id);
                                }}
                              >
                                <Trash2 size={14} aria-hidden="true" />
                                Delete
                              </button>
                            )}
                          </Popover.Content>
                        </Popover.Root>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            {!conversations.length && !collapsed && (
              <p className="duo-sb-empty">No chats yet. Start a new one.</p>
            )}
            {!!conversations.length && !visibleConversations.length && !collapsed && (
              <p className="duo-sb-empty">No chats match that search.</p>
            )}
          </div>
        </div>
      )}

      {showAgents && (
        <div className="duo-sb-section">
          <div className="duo-sb-section-head">
            {!collapsed && <span className="sp-overline">Agents</span>}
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
                placeholder="Search agents"
                aria-label="Search agents"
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
      )}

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
