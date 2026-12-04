import { ArrowUp, Link2, MessageSquare, Mic, PanelRight, Plus, ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import deskImage from "./assets/agent-desk.jpg";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import type { ChatMessageData } from "./components/ChatMessage.tsx";
import { ChatMessage } from "./components/ChatMessage.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { PanelHeader } from "./components/PanelHeader.tsx";
import { ThemeController } from "./theme.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./shell.css";
import "./components.css";
import "./grok.css";
import "./duo.css";
import "./sidebar.css";
import "./design/spotify.css";

type PreviewView = "idle" | "running" | "takeover" | "rail" | "settings";

function viewFromLocation(): PreviewView {
  const value = new URLSearchParams(window.location.search).get("view");
  if (value === "running" || value === "takeover" || value === "rail" || value === "settings") {
    return value;
  }
  return "idle";
}

const user: ChatMessageData = {
  id: "u1",
  role: "user",
  content: "Open the contact page, dismiss the banner, and send a short note.",
};

const assistant: ChatMessageData = {
  id: "a1",
  role: "assistant",
  content: "Sent. The page now says thanks, and the cookie banner is gone.",
};

function Preview() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const initial = viewFromLocation();
  const [collapsed, setCollapsed] = useState(initial === "rail");
  const [rightOpen, setRightOpen] = useState(() => window.innerWidth >= 1100);
  const [view, setView] = useState<PreviewView>(initial);
  const takeover = view === "takeover";
  const running = view === "running" || takeover;
  const settings = view === "settings";

  return (
    <ThemeController>
      <div
        className={[
          "app-shell",
          collapsed ? "is-sidebar-collapsed" : "",
          rightOpen ? "is-right-open" : "is-right-collapsed",
          takeover ? "is-takeover" : "",
        ].join(" ")}
        style={{
          ["--left-w" as string]: collapsed ? "72px" : "280px",
          ["--right-w" as string]: "332px",
          height: "100vh",
        }}
      >
        <div className="window-titlebar">
          <span className="titlebar-name">Kitty</span>
        </div>
        <div className="sp-body">
          <div className="sp-left">
            <DuoSidebar
              collapsed={collapsed}
              onToggleCollapsed={() => setCollapsed((value) => !value)}
              navItems={[
                {
                  id: "chat",
                  label: "Chat",
                  tooltip: "Chat",
                  icon: <MessageSquare className="glyph" aria-hidden="true" />,
                  onClick: () => setView("idle"),
                },
                {
                  id: "security",
                  label: "Security",
                  tooltip: "Security",
                  icon: <ShieldCheck className="glyph" aria-hidden="true" />,
                  onClick: () => setView("settings"),
                },
                {
                  id: "connectors",
                  label: "Connectors",
                  tooltip: "Connectors",
                  icon: <Link2 className="glyph" aria-hidden="true" />,
                  onClick: () => setView("settings"),
                },
              ]}
              activeNavId={settings ? "security" : "chat"}
              shortcutMod="Ctrl+"
              bots={[
                { id: "ada", name: "Main", role: "Assistant", running },
                { id: "demo", name: "Demo Bot for Linear research", role: "Researcher" },
              ]}
              selectedBotId="ada"
              botQuery=""
              onBotQueryChange={() => {}}
              onSelectBot={() => setView("idle")}
              onNewBot={() => {}}
              canCreateBot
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
                  <ChatMessage
                    item={user}
                    index={0}
                    botName="Main"
                    onDecide={() => {}}
                    onError={() => {}}
                  />
                  {running && (
                    <ActivityGroup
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
                  )}
                  {running && (
                    <ChatMessage
                      item={assistant}
                      index={1}
                      botName="Main"
                      onDecide={() => {}}
                      onError={() => {}}
                    />
                  )}
                </div>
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
              </>
            )}
          </main>
          {rightOpen && (
            <aside className="sp-right" aria-label="Agent">
              <div className="sp-now">
                <div className="sp-now-head">
                  <AgentAvatar name="Main" />
                  <div>
                    <strong>Main</strong>
                    <div className="sp-player-sub">{running ? "Working" : "Ready"}</div>
                  </div>
                </div>
                <div className="sp-tabs" role="tablist">
                  <button type="button" className="sp-tab is-active" role="tab" aria-selected>
                    Activity
                  </button>
                  <button type="button" className="sp-tab" role="tab">
                    Library
                  </button>
                </div>
                <div className="sp-computer-card">
                  <div className="sp-overline">Computer</div>
                  {!takeover && (
                    <div className="sp-stage">
                      <img src={deskImage} alt="" />
                    </div>
                  )}
                  <p className="sp-player-sub">
                    {takeover
                      ? "Live view is in the main panel."
                      : "The computer stays here until you take over."}
                  </p>
                  {!takeover && (
                    <button type="button" className="primary" onClick={() => setView("takeover")}>
                      Take over
                    </button>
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
