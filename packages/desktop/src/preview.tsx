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
import { type CSSProperties, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import deskImage from "./assets/agent-desk.jpg";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { LiveActivity } from "./components/LiveActivity.tsx";
import { ChatMessage } from "./components/ChatMessage.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { PanelHeader } from "./components/PanelHeader.tsx";
import { ThemeController } from "./theme.tsx";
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

type PreviewView = "idle" | "running" | "takeover" | "settings";

function Preview() {
  const [view, setView] = useState<PreviewView>("idle");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<"activity" | "library">("activity");
  const scrollRef = useRef<HTMLDivElement>(null);
  const running = view === "running" || view === "takeover";
  const takeover = view === "takeover";
  const settings = view === "settings";
  const user = {
    id: "u1",
    role: "user" as const,
    content: "Open Linear and summarize my assigned issues.",
  };
  const assistant = {
    id: "a1",
    role: "assistant" as const,
    content: "On it — opening Linear and gathering your assigned issues.",
  };

  return (
    <ThemeController>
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
                  onClick: () => setView("settings"),
                },
              ]}
              activeNavId={settings ? "settings" : "chat"}
              shortcutMod="Ctrl+"
              bots={[
                { id: "ada", name: "Main", role: "Assistant", running },
                {
                  id: "demo",
                  name: "Demo Bot for Linear research with a very long agent name that should ellipsis",
                  role: "Researcher",
                },
              ]}
              selectedBotId="ada"
              botQuery=""
              onBotQueryChange={() => {}}
              onSelectBot={() => setView("idle")}
              onNewBot={() => {}}
              canCreateBot
              conversations={[
                {
                  id: "c1",
                  botId: "ada",
                  title:
                    "Plan a recurring weekly standup agenda with action items and owners across product, design, and engineering",
                  createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
                  updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
                  preview: "IND vs AUS · draft the notes from last week's call",
                },
                {
                  id: "c2",
                  botId: "ada",
                  title: "what my calendar looks like tomorrow morning before the board sync",
                  createdAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
                  updatedAt: new Date(Date.now() - 26 * 60 * 60 * 1000).toISOString(),
                  preview: "Three meetings and one focus block",
                },
                {
                  id: "c3",
                  botId: "ada",
                  title: "Use your browser to compare flight prices for NYC next month",
                  createdAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
                  updatedAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
                  preview: "",
                },
              ]}
              selectedConversationId="c1"
              onSelectConversation={() => {}}
              onNewChat={() => {}}
              onRenameConversation={() => {}}
              onDeleteConversation={() => {}}
              accountName="UA"
              connected
              gatewayLabel="127.0.0.1:8787"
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
            ) : settings ? (
              <section className="messages memory-view">
                <PanelHeader
                  title="Security & approvals"
                  subtitle="Choose how this bot handles tool permissions."
                />
                <p className="sp-player-sub">No exceptions yet. New tools ask the first time.</p>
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
                  {view === "idle" ? (
                    <div className="welcome">
                      <h1>Hey! Message Main</h1>
                      <p>Pick a prompt or type your own.</p>
                      <div className="suggestion-row">
                        <button type="button">What can you help me with?</button>
                        <button type="button">Review my connected accounts</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <ChatMessage
                        item={user}
                        index={0}
                        botName="Main"
                        onDecide={() => {}}
                        onError={() => {}}
                      />
                      {running ? (
                        <LiveActivity label="Opening example.com…" stepCount={4} />
                      ) : (
                        <>
                          <ActivityGroup
                            status="done"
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
                            ]}
                          />
                          <ChatMessage
                            item={assistant}
                            index={1}
                            botName="Main"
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
                <h2 className="sp-agent-title">Main</h2>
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
      </div>
    </ThemeController>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Preview />);
