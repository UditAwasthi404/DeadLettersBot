import {
  ArrowUp,
  MessageSquare,
  Mic,
  PanelRight,
  Plus,
  Search,
  ShieldCheck,
  X,
} from "./design/icons/index.ts";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CommandPalette } from "./command-palette.tsx";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import { ChatMessage } from "./components/ChatMessage.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { LiveActivity } from "./components/LiveActivity.tsx";
import { PanelHeader } from "./components/PanelHeader.tsx";
import { ThemeToggle } from "./components/ThemeToggle.tsx";
import { Skeleton } from "./components/Skeleton.tsx";
import { Welcome } from "./components/Welcome.tsx";
import { agentDeskFor } from "./design/theme-rasters.ts";
import { ThemeController, useThemeMode } from "./theme.tsx";
import { WindowTitlebar } from "./titlebar.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/personalization.css";
import "./design/themes.css";
import "./design/liquid-glass.css";
import "./design/ultron.css";
import "./design/tokens.css";
import "./design/glass.css";
import "./shell.css";
import "./design/window-chrome.css";
import "./components.css";
import "./grok.css";
import "./duo.css";
import "./sidebar.css";
import "./design/spotify.css";
import "./design/google.css";
import "./design/message-thread.css";

type PreviewView =
  | "idle"
  | "running"
  | "takeover"
  | "settings"
  | "approval"
  | "palette"
  | "thread"
  | "library"
  | "agents"
  | "offline"
  | "loading"
  | "stream"
  | "security"
  | "memory";

function viewFromHash(): PreviewView {
  const hash = window.location.hash.replace("#", "");
  if (hash === "chat") return "thread";
  if (
    hash === "idle" ||
    hash === "running" ||
    hash === "takeover" ||
    hash === "settings" ||
    hash === "approval" ||
    hash === "palette" ||
    hash === "thread" ||
    hash === "library" ||
    hash === "agents" ||
    hash === "offline" ||
    hash === "loading" ||
    hash === "stream" ||
    hash === "security" ||
    hash === "memory"
  ) {
    return hash;
  }
  return "idle";
}

function Preview() {
  const { brandTheme } = useThemeMode();
  const deskImage = agentDeskFor(brandTheme);
  const [view, setView] = useState<PreviewView>(viewFromHash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<"activity" | "library">(
    viewFromHash() === "library" ? "library" : "activity",
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sync = () => setView(viewFromHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  const running = view === "running" || view === "takeover" || view === "stream";
  const takeover = view === "takeover";
  const settings = view === "settings";
  const security = view === "security";
  const memory = view === "memory";
  const libraryPage = settings || security || memory;
  const offline = view === "offline";
  const loading = view === "loading";
  const showThread =
    view === "running" ||
    view === "approval" ||
    view === "palette" ||
    view === "thread" ||
    view === "stream";
  const user = {
    id: "u1",
    role: "user" as const,
    content: "Open Linear and summarize my assigned issues.",
  };
  const assistant = {
    id: "a1",
    role: "assistant" as const,
    runId: view === "stream" ? "run_1" : undefined,
    endTurn: view !== "stream",
    content:
      view === "thread" || view === "stream"
        ? [
            "Two issues are assigned to you.",
            "",
            "**In progress**",
            "",
            "- API-12 — token contrast in light mode",
            "- API-19 — command palette empty state",
            "",
            "```ts",
            "const ready = issues.filter((issue) => issue.state === \"Ready\");",
            "```",
            "",
            "| Issue | State |",
            "| --- | --- |",
            "| API-12 | In progress |",
            "| API-19 | Ready |",
            "",
            "Still reading the rest of the board.",
          ].join("\n")
        : "On it — opening Linear and gathering your assigned issues.",
  };
  const approval = {
    id: "ap1",
    role: "tool" as const,
    toolName: "RunShell",
    content: "rm -rf ./build && npm run deploy --workspace production",
    approval: { actionId: "act_1", permissionLevel: 2 },
  };
  const now = Date.now();
  const at = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
  const conversations = offline
    ? []
    : [
        {
          id: "c1",
          botId: "ada",
          title: "Linear issue sweep",
          preview: "Open Linear and summarize my assigned issues.",
          createdAt: at(0),
          updatedAt: at(0),
        },
        {
          id: "c2",
          botId: "ada",
          title: "Connector health",
          preview: "Review my connected accounts",
          createdAt: at(0),
          updatedAt: at(0),
        },
        {
          id: "c3",
          botId: "ada",
          title: "Release notes for the desktop",
          preview: "Draft the changelog from yesterday's commits",
          createdAt: at(1),
          updatedAt: at(1),
        },
        {
          id: "c4",
          botId: "research",
          title: "Competitor onboarding notes",
          preview: "How Linear, Raycast, and Arc open a first session",
          createdAt: at(3),
          updatedAt: at(3),
        },
        {
          id: "c5",
          botId: "ada",
          title: "Browser VM disk usage",
          preview: "Which agents still have a warm computer",
          createdAt: at(20),
          updatedAt: at(20),
        },
      ];
  const bots = offline
    ? []
    : [
        { id: "ada", name: "Main", role: "Assistant", running },
        { id: "research", name: "Research", role: "Researcher", running: view === "agents" },
        { id: "demo", name: "Demo Bot for Linear research", role: "Researcher" },
        { id: "ops", name: "Ops", role: "Automation" },
      ];

  return (
      <div
        className={`app-shell${sidebarCollapsed ? " is-sidebar-collapsed" : ""}${rightOpen ? " is-right-open" : " is-right-collapsed"}`}
        style={
          {
            ["--left-w" as string]: `${sidebarCollapsed ? 72 : 280}px`,
            ["--right-w" as string]: "360px",
            ["--agent-color" as string]: "#a8c7fa",
          } as CSSProperties
        }
      >
        <WindowTitlebar
          collapsed={sidebarCollapsed}
          onToggleSidebar={() => setSidebarCollapsed((value) => !value)}
          onSearch={() => {}}
          onError={() => {}}
        />
        <div className="sp-body">
          <div className="sp-left">
            <DuoSidebar
              collapsed={sidebarCollapsed}
              onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
              primaryNavItems={[
                {
                  id: "chat",
                  label: "Chat",
                  tooltip: "Chat",
                  icon: <MessageSquare size={16} />,
                  onClick: () => setView("idle"),
                },
                {
                  id: "settings",
                  label: "Settings",
                  tooltip: "Settings",
                  icon: <ShieldCheck size={16} />,
                  onClick: () => setView("settings"),
                },
              ]}
              moreNavItems={[
                {
                  id: "security",
                  label: "Security",
                  tooltip: "Security",
                  icon: <ShieldCheck size={16} />,
                  onClick: () => setView("security"),
                },
                {
                  id: "memory",
                  label: "Memory",
                  tooltip: "Memory",
                  icon: <ShieldCheck size={16} />,
                  onClick: () => setView("memory"),
                },
              ]}
              activeNavId={security ? "security" : memory ? "memory" : settings ? "settings" : "chat"}
              shortcutMod="Ctrl+"
              initialFilter={view === "agents" ? "agents" : view === "running" ? "running" : "chats"}
              bots={bots}
              selectedBotId={offline ? "" : "ada"}
              botQuery=""
              onBotQueryChange={() => {}}
              onSelectBot={() => setView("idle")}
              onNewBot={() => {}}
              canCreateBot
              conversations={conversations}
              selectedConversationId="c1"
              onSelectConversation={() => setView("running")}
              onNewChat={() => setView("idle")}
              onRenameConversation={() => {}}
              onDeleteConversation={() => {}}
              accountName="UA"
              connected={!offline}
              gatewayLabel={offline ? "Not connected" : "127.0.0.1:8787"}
              connectOpen={false}
              onConnectOpenChange={() => {}}
              connectPanel={null}
            />
          </div>
          <main className={`sp-main chat-panel${takeover ? " is-computer-main" : ""}`}>
            {takeover ? (
              <section className="sp-takeover" aria-label="Take over">
                <div className="sp-takeover-stage">
                  <img src={deskImage} alt="" />
                </div>
                <div className="agent-takeover-pill">
                  <span>You're in control</span>
                  <button type="button" className="primary" onClick={() => setView("running")}>
                    Hand back
                  </button>
                </div>
              </section>
            ) : libraryPage ? (
              <section
                className={`messages memory-view kitty-panel-enter${settings ? " settings-view" : ""}${security ? " security-view" : ""}`}
              >
                {security ? (
                  <>
                    <PanelHeader
                      title="Security & approvals"
                      subtitle="Choose how this bot handles tool permissions and exceptions."
                    />
                    <article className="memory-entry security-policy-card">
                      <h3>Default permission level</h3>
                      <div className="approval-default-field">
                        <span>For tools without an Auto Review rule</span>
                        <button type="button" className="rt-SelectTrigger">
                          Ask once per tool
                        </button>
                      </div>
                      <p className="settings-copy">
                        Higher levels add more review. Screen handoff pauses the bot and gives you
                        control of its browser session.
                      </p>
                    </article>
                    <article className="memory-entry security-policy-card">
                      <h3>Auto Review rules</h3>
                      <p className="settings-copy">
                        Match an exact tool name. Ask every time opens the approval dialog. Always
                        allow skips it.
                      </p>
                      <div className="approval-rule-row">
                        <code>RunShell</code>
                        <span>Ask every time</span>
                      </div>
                      <p className="empty-note">New tools still ask the first time.</p>
                    </article>
                  </>
                ) : memory ? (
                  <>
                    <PanelHeader title="Memory" subtitle="Facts this agent keeps between chats.">
                      <button type="button">Refresh</button>
                      <button type="button">Export JSON</button>
                    </PanelHeader>
                    <article className="memory-entry">
                      <div>
                        <span className="memory-scope">user</span>
                        <small> conversation · updated today</small>
                      </div>
                      <p>Prefers concise status updates and a written plan before long tasks.</p>
                      <div className="memory-actions">
                        <button type="button">Evidence</button>
                        <button type="button">Edit</button>
                        <button type="button">Delete</button>
                      </div>
                    </article>
                    <article className="memory-entry">
                      <div>
                        <span className="memory-scope">project</span>
                        <small> manual · no expiry</small>
                      </div>
                      <p>The desktop redesign should keep the companion and both themes.</p>
                    </article>
                  </>
                ) : (
                  <>
                    <PanelHeader
                      title="Settings"
                      subtitle="Everyday preferences. Deeper tools live under More in the library."
                    />
                    <nav className="settings-jump" aria-label="Settings sections">
                      <button type="button" aria-controls="settings-appearance">
                        Appearance
                      </button>
                      <button type="button" aria-controls="settings-workspace">
                        Workspace
                      </button>
                      <button type="button" aria-controls="settings-companion">
                        Companion
                      </button>
                    </nav>
                    <article id="settings-appearance" className="memory-entry settings-card">
                      <h3>Appearance</h3>
                      <p className="settings-copy">
                        Light or dark, plus color themes and companion icons — stored on this
                        device.
                      </p>
                      <ThemeToggle />
                    </article>
                    <article id="settings-workspace" className="memory-entry settings-card">
                      <h3>Workspace</h3>
                      <p className="settings-copy">Connected to 127.0.0.1:8787</p>
                      <div className="memory-actions">
                        <button type="button">Connection</button>
                        <button type="button">Model</button>
                      </div>
                    </article>
                    <article id="settings-companion" className="memory-entry settings-card">
                      <h3>Companion</h3>
                      <label className="skill-approval-toggle">
                        <input type="checkbox" defaultChecked readOnly />
                        Show the companion on the desktop
                      </label>
                      <label className="skill-approval-toggle">
                        <input type="checkbox" defaultChecked readOnly />
                        Soft mew sounds
                      </label>
                    </article>
                  </>
                )}
              </section>
            ) : (
              <>
                <header className="chat-header sp-main-header">
                  <div className="chat-identity">
                    <div className="chat-pill">
                      <AgentAvatar name="Main" size="sm" />
                      <strong>Main</strong>
                    </div>
                  </div>
                  <div className="header-actions">
                    <button
                      type="button"
                      aria-label={rightOpen ? "Hide agent panel" : "Show agent panel"}
                      onClick={() => setRightOpen((value) => !value)}
                    >
                      <PanelRight size={16} aria-hidden="true" />
                    </button>
                  </div>
                </header>
                <div className="messages sp-scroll" ref={scrollRef}>
                  {loading ? (
                    <div className="chat-skeleton">
                      <Skeleton lines={2} label="Loading conversation" />
                      <Skeleton lines={4} label="Loading conversation" />
                    </div>
                  ) : !showThread ? (
                    <Welcome
                      botName={offline ? undefined : "Main"}
                      disabled={offline}
                      onPick={() => setView("running")}
                    />
                  ) : (
                    <>
                      <ChatMessage
                        item={user}
                        index={0}
                        botName="Main"
                        onDecide={() => {}}
                        onError={() => {}}
                      />
                      {view === "approval" ? (
                        <ChatMessage
                          item={approval}
                          index={1}
                          botName="Main"
                          onDecide={() => {}}
                          onError={() => {}}
                        />
                      ) : null}
                      {view === "approval" ? null : view === "running" ? (
                        <LiveActivity label="Opening example.com…" stepCount={4} />
                      ) : (
                        <>
                          <ActivityGroup
                            status={view === "stream" ? "live" : "done"}
                            defaultOpen={view === "thread" || view === "stream"}
                            durationMs={42_000}
                            steps={[
                              {
                                id: "t1",
                                role: "tool",
                                toolName: "Computer",
                                content: JSON.stringify({
                                  action: "navigate",
                                  url: "https://example.com",
                                }),
                                modality: "text",
                              },
                              {
                                id: "t2",
                                role: "assistant",
                                content: "Linear is open. Reading the assigned list.",
                                modality: "text",
                              },
                            ]}
                          />
                          {view === "stream" ? (
                            <LiveActivity label="Writing the summary…" stepCount={2} />
                          ) : null}
                          <ChatMessage
                            item={assistant}
                            index={1}
                            botName="Main"
                            streaming={view === "stream"}
                            onDecide={() => {}}
                            onError={() => {}}
                          />
                        </>
                      )}
                    </>
                  )}
                </div>
                <div className="composer-dock">
                  <form className="composer">
                    <button type="button" className="composer-icon" aria-label="Attach">
                      <Plus size={16} aria-hidden="true" />
                    </button>
                    <textarea rows={1} readOnly value="" placeholder="Message Main" />
                    <div className="composer-footer">
                      <button type="button" className="composer-icon" aria-label="Voice">
                        <Mic size={16} aria-hidden="true" />
                      </button>
                      <button type="button" className="primary" aria-label="Send">
                        <ArrowUp size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </form>
                </div>
              </>
            )}
          </main>
          {rightOpen && (
            <aside className="sp-right" aria-label="Agent">
              <div className="sp-now">
                <div className="sp-agent-top">
                  {rightTab === "library" ? (
                    <button type="button" className="sp-agent-circle" aria-label="Search library">
                      <Search size={18} aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="sp-agent-top-spacer" aria-hidden="true" />
                  )}
                  <span aria-hidden="true" />
                  <button
                    type="button"
                    className="sp-agent-circle"
                    aria-label="Hide agent panel"
                    onClick={() => setRightOpen(false)}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </div>
                <div className="sp-agent-identity">
                  <AgentAvatar name="Main" size="md" />
                  <div className="sp-agent-identity-copy">
                    <h2 className="sp-agent-title">{offline ? "Choose an agent" : "Main"}</h2>
                    <p className="sp-agent-kicker">
                      <span
                        className={`sp-agent-presence${running ? " is-live" : offline ? "" : " is-idle"}`}
                        aria-hidden="true"
                      />
                      {offline ? "Pick an agent in the library" : running ? "Working" : "Assistant"}
                    </p>
                  </div>
                </div>
                <div className="sp-tabs" role="tablist">
                  <button
                    type="button"
                    className={`sp-tab${rightTab === "activity" ? " is-active" : ""}`}
                    role="tab"
                    aria-selected={rightTab === "activity"}
                    onClick={() => setRightTab("activity")}
                  >
                    Activity
                  </button>
                  <button
                    type="button"
                    className={`sp-tab${rightTab === "library" ? " is-active" : ""}`}
                    role="tab"
                    aria-selected={rightTab === "library"}
                    onClick={() => setRightTab("library")}
                  >
                    Library
                  </button>
                </div>
                <div className="sp-agent-scroll">
                  {rightTab === "activity" ? (
                    <>
                      <section className="sp-agent-section">
                        <div className="sp-agent-label">Tasks</div>
                        <div className="sp-agent-card">
                          <button type="button" className="sp-agent-row">
                            <span className="sp-agent-row-copy">
                              <span className="sp-agent-row-title">
                                {running ? "Open Linear and summarize issues" : "No active task"}
                              </span>
                              <span className="sp-agent-row-sub">
                                {running ? "Working" : "Ready"}
                              </span>
                            </span>
                          </button>
                        </div>
                      </section>
                      <section className="sp-agent-section">
                        <div className="sp-agent-label">Computer</div>
                        <div className="sp-agent-card">
                          <div className="sp-agent-row sp-agent-row--computer">
                            <button
                              type="button"
                              className="sp-agent-computer-hit"
                              onClick={() => setView("takeover")}
                            >
                              <span className="sp-agent-row-copy">
                                <span className="sp-agent-row-title">Main&apos;s computer</span>
                                <span className="sp-agent-row-sub">
                                  {takeover ? "Working" : running ? "Awake" : "Asleep"}
                                </span>
                              </span>
                            </button>
                            <div className="sp-agent-thumb">
                              <div className="sp-stage">
                                <img src={deskImage} alt="" />
                              </div>
                              {!takeover ? (
                                <button
                                  type="button"
                                  className="sp-agent-takeover"
                                  onClick={() => setView("takeover")}
                                >
                                  <span>Take over</span>
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </section>
                      <section className="sp-agent-section">
                        <div className="sp-agent-label">Model</div>
                        <div className="sp-agent-card">
                          <div className="sp-agent-row">
                            <span className="sp-agent-row-title">Model</span>
                            <button type="button" className="sp-agent-pill">
                              Default
                            </button>
                          </div>
                          <div className="sp-agent-row">
                            <span className="sp-agent-row-title">Mode</span>
                            <button type="button" className="sp-agent-pill">
                              Standard
                            </button>
                          </div>
                        </div>
                      </section>
                    </>
                  ) : (
                    <>
                      <div className="sp-agent-filters">
                        <div className="sp-agent-filters-list">
                          <button type="button" className="sp-agent-chip is-selected">
                            All
                          </button>
                          <button type="button" className="sp-agent-chip">
                            Pages
                          </button>
                          <button type="button" className="sp-agent-chip">
                            Media
                          </button>
                          <button type="button" className="sp-agent-chip">
                            Files
                          </button>
                        </div>
                      </div>
                      <section className="sp-agent-section">
                        <div className="sp-agent-label">Today</div>
                        <div className="sp-agent-card">
                          <div className="sp-agent-row">
                            <span className="sp-agent-row-copy">
                              <span className="sp-agent-row-title">Nothing saved yet</span>
                            </span>
                          </div>
                        </div>
                      </section>
                    </>
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
        <CommandPalette
          open={view === "palette"}
          onOpenChange={(open) => {
            if (!open) setView("idle");
          }}
          commands={[
            {
              id: "chat",
              label: "Chat",
              group: "Pages",
              shortcut: "Ctrl+1",
              run: () => setView("idle"),
            },
            {
              id: "settings",
              label: "Settings",
              group: "Pages",
              shortcut: "Ctrl+3",
              run: () => setView("settings"),
            },
            {
              id: "security",
              label: "Security",
              group: "Pages",
              shortcut: "Ctrl+4",
              run: () => setView("settings"),
            },
            { id: "ada", label: "Main", group: "Bots", run: () => setView("running") },
            {
              id: "demo",
              label: "Demo Bot for Linear research",
              group: "Bots",
              run: () => setView("running"),
            },
          ]}
        />
      </div>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <ThemeController>
      <Preview />
    </ThemeController>,
  );
}
