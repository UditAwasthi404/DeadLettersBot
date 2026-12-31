import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { searchSnippet, splitHighlight } from "../../chat-title.ts";
import { BotAvatar, type RailBot } from "../../components/BotRail.tsx";
import { formatChatTimestamp } from "../../conversation-buckets.ts";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from "../../design/icons/index.ts";
import { useDisclosure } from "../../design/motion.ts";
import { searchMessages } from "../../history-query.ts";

export type SettingsPage = {
  id: string;
  label: string;
  hint: string;
  icon: ReactNode;
  disabled?: boolean;
  shortcut?: string;
  onOpen: () => void;
};

export type SettingsMessage = {
  id: string;
  role: string;
  content: string;
  runId?: string;
  createdAt?: string;
};

export type SettingsFocus = {
  group: "search" | "connection" | "bots";
  nonce: number;
  botId?: string;
} | null;

export type WorkspaceSettingsProps = {
  pages: readonly SettingsPage[];
  bots: readonly RailBot[];
  selectedBotId: string;
  canManageBots: boolean;
  onSelectBot: (id: string) => void;
  onNewBot: () => void;
  onRenameBot: (id: string, name: string) => void;
  onSetMaster: (id: string, enabled: boolean) => void;
  onDeleteBot: (id: string) => void;
  onTogglePin: (id: string) => void;
  onReorder: (fromId: string, toId: string) => void;
  onClearHistory: (id: string) => void;
  messages: readonly SettingsMessage[];
  loadMessages?: () => Promise<readonly SettingsMessage[]>;
  onOpenMessage: (message: SettingsMessage) => void;
  accountName: string;
  connected: boolean;
  gatewayLabel: string;
  connection: ReactNode;
  focus?: SettingsFocus;
};

function Highlighted({ text, query }: { text: string; query: string }) {
  return splitHighlight(text, query).map((part, index) =>
    part.match ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: static fragments
      <mark key={index} className="ws-hit">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

function MessageSearch({
  botName,
  messages,
  loadMessages,
  onOpenMessage,
  focusNonce,
}: {
  botName: string;
  messages: readonly SettingsMessage[];
  loadMessages?: () => Promise<readonly SettingsMessage[]>;
  onOpenMessage: (message: SettingsMessage) => void;
  focusNonce: number;
}) {
  const [query, setQuery] = useState("");
  const [older, setOlder] = useState<readonly SettingsMessage[] | null>(null);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const requested = useRef(false);

  useEffect(() => {
    if (!focusNonce) return;
    input.current?.focus({ preventScroll: true });
    input.current?.scrollIntoView?.({ block: "center" });
  }, [focusNonce]);

  const active = query.trim().length >= 2;
  useEffect(() => {
    if (!active || !loadMessages || requested.current) return;
    requested.current = true;
    setLoading(true);
    loadMessages()
      .then(setOlder)
      .catch(() => setOlder([]))
      .finally(() => setLoading(false));
  }, [active, loadMessages]);

  const hits = useMemo(
    () => (active ? searchMessages([...(older ?? []), ...messages], query) : []),
    [active, older, messages, query],
  );

  return (
    <>
      <input
        ref={input}
        className="ws-input"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={`Search messages with ${botName}`}
        aria-label="Search messages"
      />
      {active ? (
        <div className="ws-results" aria-live="polite">
          {hits.map((hit) => (
            <button
              key={`${hit.id}:${hit.role}`}
              type="button"
              className="ws-result"
              onClick={() => onOpenMessage(hit)}
            >
              <span className="ws-result-meta">
                {hit.role === "user" ? "You" : botName}
                {hit.createdAt ? ` · ${formatChatTimestamp(hit.createdAt)}` : ""}
              </span>
              <span>
                <Highlighted
                  text={searchSnippet(hit.content.replace(/\s+/g, " "), query, 60)}
                  query={query}
                />
              </span>
            </button>
          ))}
          {loading ? <p className="dlb-settings-hint">Searching older messages…</p> : null}
          {!loading && !hits.length ? <p className="dlb-settings-hint">No matching messages.</p> : null}
        </div>
      ) : null}
    </>
  );
}

function BotActions({ open, children }: { open: boolean; children: ReactNode }) {
  const body = useDisclosure(open);
  return body.mounted ? (
    <div className="ws-actions" ref={body.ref}>
      {children}
    </div>
  ) : null;
}

function BotManager(props: WorkspaceSettingsProps) {
  const [query, setQuery] = useState("");
  const [runningOnly, setRunningOnly] = useState(false);
  const [openId, setOpenId] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const focusBot = props.focus?.group === "bots" ? props.focus.botId : undefined;
  const focusNonce = props.focus?.nonce ?? 0;
  useEffect(() => {
    if (!focusBot || !focusNonce) return;
    setQuery("");
    setRunningOnly(false);
    setOpenId(focusBot);
    const row = Array.from(list.current?.children ?? []).find(
      (node) => (node as HTMLElement).dataset.botId === focusBot,
    );
    row?.scrollIntoView?.({ block: "center" });
  }, [focusBot, focusNonce]);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const needle = query.trim().toLowerCase();
  const running = props.bots.filter((bot) => bot.running).length;
  const visible = props.bots.filter(
    (bot) =>
      (!runningOnly || bot.running) &&
      (!needle || `${bot.name} ${bot.role}`.toLowerCase().includes(needle)),
  );

  return (
    <>
      <div className="ws-toolbar">
        <input
          className="ws-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a bot"
          aria-label="Find a bot"
        />
        <button
          type="button"
          className={`ws-btn${runningOnly ? " is-on" : ""}`}
          aria-pressed={runningOnly}
          onClick={() => setRunningOnly((value) => !value)}
        >
          Running ({running})
        </button>
        <button
          type="button"
          className="ws-btn"
          disabled={!props.canManageBots}
          onClick={props.onNewBot}
        >
          <Plus size={14} aria-hidden="true" />
          New bot
        </button>
      </div>
      <ul className="ws-bots" ref={list}>
        {visible.map((bot) => {
          const index = props.bots.findIndex((item) => item.id === bot.id);
          const above = props.bots[index - 1];
          const below = props.bots[index + 1];
          const open = openId === bot.id;
          const act = (run: () => void) => () => {
            setOpenId("");
            run();
          };
          return (
            <li key={bot.id} data-bot-id={bot.id} className={`ws-bot${bot.id === props.selectedBotId ? " is-selected" : ""}`}>
              <div className="ws-bot-row">
                {renaming?.id === bot.id ? (
                  <form
                    className="ws-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (renaming.name.trim()) props.onRenameBot(bot.id, renaming.name.trim());
                      setRenaming(null);
                    }}
                  >
                    <input
                      className="ws-input"
                      aria-label={`New name for ${bot.name}`}
                      value={renaming.name}
                      maxLength={80}
                      // biome-ignore lint/a11y/noAutofocus: opened by the Rename action
                      autoFocus
                      onChange={(event) => setRenaming({ id: bot.id, name: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                    />
                    <button type="submit" className="ws-btn" disabled={!renaming.name.trim()}>
                      Save
                    </button>
                    <button type="button" className="ws-btn" onClick={() => setRenaming(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="ws-bot-open"
                    aria-label={`Open ${bot.name}`}
                    onClick={() => props.onSelectBot(bot.id)}
                  >
                    <BotAvatar botId={bot.id} name={bot.name} size="sm" />
                    <span className="ws-copy">
                      <strong>{bot.name}</strong>
                      <small>
                        {[
                          bot.pinned ? "Pinned" : "",
                          bot.hostMaster ? "Master" : "",
                          bot.controlling ? "On this PC" : bot.running ? "Running" : "Idle",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  className="ws-icon"
                  aria-label={`Options for ${bot.name}`}
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? "" : bot.id)}
                >
                  {open ? <ChevronDown size={16} aria-hidden="true" /> : <MoreHorizontal size={16} aria-hidden="true" />}
                </button>
              </div>
              <BotActions open={open}>
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={!props.canManageBots}
                    onClick={act(() => setRenaming({ id: bot.id, name: bot.name }))}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    Rename
                  </button>
                  <button type="button" className="ws-btn" onClick={() => props.onTogglePin(bot.id)}>
                    <Pin size={14} aria-hidden="true" />
                    {bot.pinned ? "Unpin" : "Pin"}
                  </button>
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={!props.canManageBots}
                    onClick={() => props.onSetMaster(bot.id, !bot.hostMaster)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    {bot.hostMaster ? "Remove master" : "Make master"}
                  </button>
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={!above || Boolean(above.pinned) !== Boolean(bot.pinned)}
                    onClick={() => above && props.onReorder(bot.id, above.id)}
                  >
                    <ArrowUp size={14} aria-hidden="true" />
                    Move up
                  </button>
                  <button
                    type="button"
                    className="ws-btn"
                    disabled={!below || Boolean(below.pinned) !== Boolean(bot.pinned)}
                    onClick={() => below && props.onReorder(bot.id, below.id)}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                    Move down
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-danger"
                    disabled={!props.canManageBots || bot.running}
                    onClick={act(() => props.onClearHistory(bot.id))}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Clear history
                  </button>
                  <button
                    type="button"
                    className="ws-btn is-danger"
                    disabled={!props.canManageBots}
                    onClick={act(() => props.onDeleteBot(bot.id))}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    Delete bot
                  </button>
              </BotActions>
            </li>
          );
        })}
      </ul>
      {!visible.length ? (
        <p className="dlb-settings-hint">
          {!props.bots.length
            ? props.connected
              ? "No bots yet."
              : "Connect to load your bots."
            : runningOnly
              ? "Nothing is running."
              : "No matching bots."}
        </p>
      ) : null}
    </>
  );
}

/** Workspace pages, bot management, message search and connection, housed in Settings. */
export function WorkspaceSettings({
  filter,
  placement,
  ...props
}: WorkspaceSettingsProps & { filter: string; placement: "top" | "bottom" }) {
  const matches = (text: string) => !filter || text.toLowerCase().includes(filter);
  const connectionRef = useRef<HTMLElement>(null);
  const focusNonce = props.focus?.nonce ?? 0;
  const focusGroup = props.focus?.group;

  useEffect(() => {
    if (placement === "bottom" && focusGroup === "connection" && focusNonce)
      connectionRef.current?.scrollIntoView?.({ block: "center" });
  }, [placement, focusGroup, focusNonce]);

  if (placement === "bottom") {
    if (!matches("account connection gateway connect disconnect sign out token")) return null;
    return (
      <article ref={connectionRef} className="dlb-settings-group" data-settings-group="connection">
        <h3>Account &amp; Connection</h3>
        <p className="dlb-settings-hint ws-status">
          <i className={props.connected ? "is-online" : ""} aria-hidden="true" />
          {props.accountName || "You"} · {props.connected ? "Connected" : "Offline"} ·{" "}
          {props.gatewayLabel}
        </p>
        {props.connection}
      </article>
    );
  }

  const pages = matches("workspace tools")
    ? props.pages
    : props.pages.filter((page) => matches(`${page.label} ${page.hint}`));
  const selected = props.bots.find((bot) => bot.id === props.selectedBotId);

  return (
    <>
      {pages.length ? (
        <article className="dlb-settings-group" data-settings-group="workspace">
          <h3>Workspace</h3>
          <div className="ws-pages">
            {pages.map((page) => (
              <button
                key={page.id}
                type="button"
                className="ws-page"
                disabled={page.disabled}
                title={page.shortcut ? `${page.label} (${page.shortcut})` : page.label}
                onClick={page.onOpen}
              >
                <span className="ws-page-icon" aria-hidden="true">
                  {page.icon}
                </span>
                <span className="ws-copy">
                  <strong>{page.label}</strong>
                  <small>{page.hint}</small>
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        </article>
      ) : null}
      {matches("bots agents rename delete master pin reorder running clear history") ? (
        <article className="dlb-settings-group" data-settings-group="bots">
          <h3>Bots</h3>
          <BotManager {...props} />
        </article>
      ) : null}
      {selected && matches("search messages find chat history") ? (
        <article className="dlb-settings-group" data-settings-group="search">
          <h3 className="ws-title">
            <Search size={15} aria-hidden="true" />
            Search messages
          </h3>
          <MessageSearch
            key={selected.id}
            botName={selected.name}
            messages={props.messages}
            loadMessages={props.loadMessages}
            onOpenMessage={props.onOpenMessage}
            focusNonce={focusGroup === "search" ? focusNonce : 0}
          />
        </article>
      ) : null}
    </>
  );
}
