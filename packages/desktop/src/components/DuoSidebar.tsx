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
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import deadletterMark from "../assets/brand/deadletter-mark.png";
import ultronMark from "../assets/brand/ultron-mark.png";
import { type ConversationListItem, groupConversationsByBucket } from "../conversation-buckets.ts";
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
  hostMaster?: boolean;
  controlling?: boolean;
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
  /** First library filter. Later navigation to Chat still switches to chats. */
  initialFilter?: LibraryFilter;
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
        {item.icon}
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
  initialFilter,
}: DuoSidebarProps) {
  const [filter, setFilter] = useState<LibraryFilter>(
    initialFilter ?? (activeNavId === "chat" ? "chats" : "agents"),
  );
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const theme = useOptionalThemeMode();
  const specialEdition = theme?.specialEditionActive ?? false;
  const brandTheme = theme?.brandTheme ?? "deadletter";
  const query = botQuery.trim().toLowerCase();

  const moreActive = useMemo(
    () => moreNavItems.some((item) => item.id === activeNavId),
    [moreNavItems, activeNavId],
  );

  useEffect(() => {
    if (moreActive) setMoreOpen(true);
  }, [moreActive]);

  const skipNavSync = useRef(true);
  useEffect(() => {
    if (skipNavSync.current) {
      skipNavSync.current = false;
      return;
    }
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

  const showChats = filter === "chats";
  const showAgents = filter === "agents" || filter === "running";
  const runningCount = bots.filter((bot) => bot.running).length;

  return (
    <aside className={`duo-sb${collapsed ? " is-collapsed" : ""}`} aria-label="Your Library">
      <div className="duo-sb-top">
        <div className="duo-sb-brand">
          {brandTheme === "kitty" ? (
            <span className="duo-sb-mark" aria-hidden="true">
              K
            </span>
          ) : (
            <span className="duo-sb-mark is-rendered" aria-hidden="true">
              <img src={brandTheme === "ultron" ? ultronMark : deadletterMark} alt="" />
            </span>
          )}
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
              {id === "running" && runningCount > 0 ? (
                <span className="sp-chip-count">{runningCount}</span>
              ) : null}
            </button>
          ))}
        </div>
      )}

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
            <div
              className={`duo-sb-more-panel${moreOpen ? " is-open" : ""}`}
              aria-hidden={!moreOpen}
            >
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
                            <strong className="duo-sb-bot-name">{chat.title || "New chat"}</strong>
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
              <div className="duo-sb-empty">
                <strong>No chats yet</strong>
                <span>Start one with the plus, or pick a suggestion in the main panel.</span>
              </div>
            )}
            {!!conversations.length && !visibleConversations.length && !collapsed && (
              <div className="duo-sb-empty">
                <strong>No matches</strong>
                <span>Try a shorter title, or clear the search.</span>
              </div>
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
                    aria-label={`${bot.name}, ${bot.role}${bot.hostMaster ? ", master" : ""}${bot.controlling ? ", controlling this PC" : ""}`}
                    title={`${bot.name} · ${bot.role}${bot.hostMaster ? " · Master" : ""}`}
                    onClick={() => onSelectBot(bot.id)}
                  >
                    <AgentAvatar name={bot.name} />
                    {!collapsed && (
                      <span className="duo-sb-bot-copy">
                        <strong className="duo-sb-bot-name">{bot.name}</strong>
                        <small className="duo-sb-bot-meta">
                          {bot.hostMaster ? (
                            <span className={`duo-sb-master${bot.controlling ? " is-live" : ""}`}>
                              {bot.controlling ? "On this PC" : "Master"}
                            </span>
                          ) : null}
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
              <div className="duo-sb-empty">
                <strong>{connected ? "No agents yet" : "Workspace offline"}</strong>
                <span>
                  {connected
                    ? "Create one with the plus. It gets its own computer and chat."
                    : "Connect from the account menu to load the agents in this workspace."}
                </span>
              </div>
            )}
            {!!bots.length && !visibleBots.length && !collapsed && (
              <div className="duo-sb-empty">
                <strong>{filter === "running" ? "Nothing running" : "No matches"}</strong>
                <span>
                  {filter === "running"
                    ? "Agents appear here while they are working on a turn."
                    : "Try a different name, or clear the search."}
                </span>
              </div>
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
