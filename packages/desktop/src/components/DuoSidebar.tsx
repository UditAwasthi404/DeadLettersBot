import { Popover } from "@radix-ui/themes";
import {
  type ReactElement,
  type ReactNode,
  cloneElement,
  isValidElement,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { moveId, orderByIds, parseAgentOrder } from "../agent-order.ts";
import deadletterMark from "../assets/brand/deadletter-mark.png";
import ultronMark from "../assets/brand/ultron-mark.png";
import { splitHighlight, splitPinned } from "../chat-title.ts";
import {
  type ConversationListItem,
  formatChatTimestamp,
  groupConversationsByBucket,
} from "../conversation-buckets.ts";
import {
  ChevronDown,
  LoaderCircle,
  MessageSquarePlus,
  MoreHorizontal,
  PanelLeft,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from "../design/icons/index.ts";
import { useOptionalThemeMode } from "../theme.tsx";
import { AgentAvatar } from "./AgentAvatar.tsx";
import { BrandMark } from "./BrandMark.tsx";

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
  searchText?: string;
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
  onRenameBot?: (botId: string, name: string) => void;
  onSetMaster?: (botId: string, hostMaster: boolean) => void;
  canCreateBot: boolean;
  canDeleteBot?: boolean;
  conversations?: readonly DuoSidebarConversation[];
  selectedConversationId?: string;
  onSelectConversation?: (conversationId: string) => void;
  onNewChat?: () => void;
  onRenameConversation?: (conversationId: string, title: string) => void;
  onDeleteConversation?: (conversationId: string) => void;
  runningConversationId?: string;
  unreadIds?: readonly string[];
  sectionLabel?: string;
  chatSearchNonce?: number;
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
      title={shortcutHint ? `${item.tooltip} · ${shortcutHint}` : item.tooltip}
      onClick={item.onClick}
    >
      <span className="duo-sb-nav-icon" aria-hidden="true">
        {active && isValidElement(item.icon)
          ? cloneElement(item.icon as ReactElement<{ weight?: "regular" | "fill" }>, {
              weight: "fill",
            })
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
  onRenameBot,
  onSetMaster,
  canCreateBot,
  canDeleteBot = false,
  conversations = [],
  selectedConversationId = "",
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  runningConversationId = "",
  unreadIds = [],
  sectionLabel = "Chat",
  chatSearchNonce = 0,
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
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [agentMenuId, setAgentMenuId] = useState<string | null>(null);
  const [agentOrder, setAgentOrder] = useState<string[]>(() => {
    try {
      return parseAgentOrder(localStorage.getItem("agentos:agent-order"));
    } catch {
      return [];
    }
  });
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("agentos:pinned-chats") ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
    } catch {
      return [];
    }
  });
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

  const orderedBots = orderByIds(bots, agentOrder);
  let visibleBots = query
    ? orderedBots.filter(
        (bot) => bot.name.toLowerCase().includes(query) || bot.role.toLowerCase().includes(query),
      )
    : [...orderedBots];
  if (filter === "running") visibleBots = visibleBots.filter((bot) => bot.running);

  function saveAgentOrder(next: string[]) {
    setAgentOrder(next);
    try {
      localStorage.setItem("agentos:agent-order", JSON.stringify(next));
    } catch {
      // Ignore private-mode storage failures.
    }
  }

  function moveAgent(id: string, delta: number) {
    const ids = orderedBots.map((bot) => bot.id);
    const index = ids.indexOf(id);
    const target = index + delta;
    const destination = ids[target];
    if (!destination) return;
    saveAgentOrder(moveId(ids, id, destination));
  }

  const visibleConversations = useMemo(() => {
    if (!query) return [...conversations];
    return conversations.filter((row) => {
      const hay = `${row.title}\n${row.searchText ?? ""}\n${row.preview ?? ""}`.toLowerCase();
      return hay.includes(query);
    });
  }, [conversations, query]);

  const conversationGroups = useMemo(() => {
    const { pinned, rest } = splitPinned(visibleConversations, pinnedIds);
    const dated = groupConversationsByBucket(rest);
    if (!pinned.length) return dated;
    return [{ id: "pinned" as const, label: "Pinned", items: pinned }, ...dated];
  }, [pinnedIds, visibleConversations]);

  useEffect(() => {
    if (!chatSearchNonce) return;
    setFilter("chats");
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLInputElement>(".duo-sb-chat-search input")?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [chatSearchNonce]);

  function togglePin(id: string) {
    setPinnedIds((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [id, ...current];
      try {
        localStorage.setItem("agentos:pinned-chats", JSON.stringify(next.slice(0, 20)));
      } catch {
        // Ignore private-mode storage failures.
      }
      return next.slice(0, 20);
    });
  }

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
          {brandTheme === "deadletter" || brandTheme === "ultron" ? (
            <span className="duo-sb-mark is-rendered" aria-hidden="true">
              <img src={brandTheme === "ultron" ? ultronMark : deadletterMark} alt="" />
            </span>
          ) : (
            <span className="duo-sb-mark" aria-hidden="true">
              <BrandMark theme={brandTheme} size={28} />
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
              <span>{sectionLabel}</span>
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
            shortcutHint={
              index < 9 ? (shortcutMod === "⌘" ? `⌘⌥${index + 1}` : `Ctrl+Alt+${index + 1}`) : ""
            }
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
                    shortcutHint={
                      primaryNavItems.length + index < 9
                        ? shortcutMod === "⌘"
                          ? `⌘⌥${primaryNavItems.length + index + 1}`
                          : `Ctrl+Alt+${primaryNavItems.length + index + 1}`
                        : ""
                    }
                  />
                ))}
              </div>
            </div>
          </div>
        )}
      </nav>

      {!collapsed && (
        <div
          className="duo-sb-filters"
          role="tablist"
          aria-label="Library filters"
          ref={filterTrackRef}
        >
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
            <label className="duo-sb-search duo-sb-chat-search">
              <Search size={16} aria-hidden="true" />
              <input
                className="sidebar-search"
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
                  const running = chat.id === runningConversationId;
                  const unread = unreadIds.includes(chat.id);
                  const title = chat.title || "New chat";
                  return (
                    <div
                      key={chat.id}
                      className={`duo-sb-bot-row duo-sb-chat-row${selected ? " is-selected" : ""}`}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenuOpenId(chat.id);
                      }}
                    >
                      <button
                        type="button"
                        className={`duo-sb-bot duo-sb-chat${selected ? " is-selected" : ""}${running ? " is-running" : ""}`}
                        aria-pressed={selected}
                        aria-label={title}
                        title={title}
                        onClick={() => onSelectConversation?.(chat.id)}
                      >
                        {!collapsed && (
                          <span className="duo-sb-bot-copy">
                            <span className="duo-sb-bot-title-row">
                              {unread ? <i className="duo-sb-unread" title="Unread" /> : null}
                              {running ? (
                                <LoaderCircle size={14} className="spin" aria-hidden="true" />
                              ) : null}
                              <strong className="duo-sb-bot-name">
                                <Highlighted text={title} query={query} />
                              </strong>
                              <time className="duo-sb-bot-time" dateTime={chat.updatedAt}>
                                {formatChatTimestamp(chat.updatedAt)}
                              </time>
                            </span>
                            {chat.preview ? (
                              <small className="duo-sb-bot-meta">
                                <Highlighted text={chat.preview} query={query} />
                              </small>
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
                            <button
                              type="button"
                              onClick={() => {
                                setMenuOpenId(null);
                                togglePin(chat.id);
                              }}
                            >
                              <Pin size={14} aria-hidden="true" />
                              {pinnedIds.includes(chat.id) ? "Unpin" : "Pin"}
                            </button>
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
              title="New bot (Ctrl+Shift+N)"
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
                <div
                  key={bot.id}
                  className={`duo-sb-bot-row${selected ? " is-selected" : ""}${dropTargetId === bot.id ? " is-drop-target" : ""}`}
                  draggable={!collapsed && !query}
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", bot.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(event) => {
                    if (query || collapsed) return;
                    event.preventDefault();
                    setDropTargetId(bot.id);
                  }}
                  onDragLeave={() =>
                    setDropTargetId((current) => (current === bot.id ? null : current))
                  }
                  onDrop={(event) => {
                    event.preventDefault();
                    setDropTargetId(null);
                    const fromId = event.dataTransfer.getData("text/plain");
                    if (!fromId || fromId === bot.id) return;
                    saveAgentOrder(
                      moveId(
                        orderedBots.map((item) => item.id),
                        fromId,
                        bot.id,
                      ),
                    );
                  }}
                  onContextMenu={(event) => {
                    if (collapsed) return;
                    event.preventDefault();
                    setAgentMenuId(bot.id);
                  }}
                >
                  <button
                    type="button"
                    className={`duo-sb-bot${selected ? " is-selected" : ""}${bot.running ? " is-running" : ""}`}
                    aria-pressed={selected}
                    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                    aria-label={`${bot.name}, ${bot.role}${bot.hostMaster ? ", master" : ""}${bot.controlling ? ", controlling this PC" : ""}`}
                    title={`${bot.name} · ${bot.role}${bot.hostMaster ? " · Master" : ""}. Alt+Up or Alt+Down reorders.${
                      orderedBots.findIndex((item) => item.id === bot.id) < 9
                        ? ` ${shortcutMod === "⌘" ? "⌘" : "Ctrl+"}${orderedBots.findIndex((item) => item.id === bot.id) + 1} selects.`
                        : ""
                    }`}
                    onClick={() => onSelectBot(bot.id)}
                    onKeyDown={(event) => {
                      if (query || !event.altKey) return;
                      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                      event.preventDefault();
                      moveAgent(bot.id, event.key === "ArrowUp" ? -1 : 1);
                    }}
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
                  {!collapsed && (onRenameBot || onSetMaster || (canDeleteBot && onDeleteBot)) && (
                    <Popover.Root
                      open={agentMenuId === bot.id}
                      onOpenChange={(open) => setAgentMenuId(open ? bot.id : null)}
                    >
                      <Popover.Trigger>
                        <button
                          type="button"
                          className="duo-sb-bot-delete sp-icon-btn"
                          aria-label={`Options for ${bot.name}`}
                          title="Agent options"
                          onClick={(event) => event.stopPropagation()}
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
                        {onSetMaster ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAgentMenuId(null);
                              onSetMaster(bot.id, !bot.hostMaster);
                            }}
                          >
                            <ShieldCheck size={14} aria-hidden="true" />
                            {bot.hostMaster ? "Remove master" : "Make master"}
                          </button>
                        ) : null}
                        {onRenameBot ? (
                          <button
                            type="button"
                            onClick={() => {
                              setAgentMenuId(null);
                              const next = window.prompt("Rename agent", bot.name);
                              if (next?.trim()) onRenameBot(bot.id, next.trim());
                            }}
                          >
                            <Pencil size={14} aria-hidden="true" />
                            Rename
                          </button>
                        ) : null}
                        {canDeleteBot && onDeleteBot ? (
                          <button
                            type="button"
                            className="is-danger"
                            onClick={() => {
                              setAgentMenuId(null);
                              onDeleteBot(bot.id);
                            }}
                          >
                            <Trash2 size={14} aria-hidden="true" />
                            Delete
                          </button>
                        ) : null}
                      </Popover.Content>
                    </Popover.Root>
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
                  <strong>{accountName || "You"}</strong>
                  <small>{connected ? "Connected" : "Offline"}</small>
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

function Highlighted({ text, query }: { text: string; query: string }) {
  const parts = splitHighlight(text, query);
  if (parts.length === 1 && !parts[0]?.match) return text;
  return parts.map((part, index) =>
    part.match ? (
      <mark key={`${index}-${part.text}`} className="duo-sb-hit">
        {part.text}
      </mark>
    ) : (
      <span key={`${index}-${part.text}`}>{part.text}</span>
    ),
  );
}
