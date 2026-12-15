import {
  ArrowUp,
  MessageSquare,
  Mic,
  PanelRight,
  Plus,
  Settings2,
  ShieldCheck,
  X,
} from "./design/icons/index.ts";
import { type CSSProperties, useState } from "react";
import { createRoot } from "react-dom/client";
import kittyBackdrop from "./assets/auth-backdrop.webp";
import deadletterBackdrop from "./assets/deadletter/deadletter-auth-backdrop.webp";
import ultronBackdrop from "./assets/ultron/ultron-auth-backdrop.webp";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import { ChatMessage } from "./components/ChatMessage.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { PanelHeader } from "./components/PanelHeader.tsx";
import { PersonalizationPickers } from "./components/PersonalizationPickers.tsx";
import { ThemeToggle } from "./components/ThemeToggle.tsx";
import { Welcome } from "./components/Welcome.tsx";
import type { BrandThemeId } from "./design/brand-themes.ts";
import { agentDeskFor } from "./design/theme-rasters.ts";
import { PetRig } from "./pet/rig/PetRig.tsx";
import type { PetMood } from "./pet/types.ts";
import { ThemeController, useThemeMode } from "./theme.tsx";
import { WindowTitlebar } from "./titlebar.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./design/personalization.css";
import "./design/themes.css";
import "./design/ultron.css";
import "./shell.css";
import "./components.css";
import "./grok.css";
import "./duo.css";
import "./sidebar.css";
import "./design/spotify.css";
import "./design/google.css";
import "./design/glass.css";
import "./design/liquid-glass.css";
import "./design/message-thread.css";
import "./pet/pet.css";
import "./pet/pet-skins.css";
import "./pet/pet-settings.css";

type ShotView = "empty" | "chat" | "appearance" | "pet";

function readParam(name: string): string {
  return new URLSearchParams(window.location.search).get(name) ?? "";
}

function readTheme(): BrandThemeId {
  const theme = readParam("theme");
  if (theme === "kitty" || theme === "ultron" || theme === "deadletter" || theme === "glass") return theme;
  return "deadletter";
}

function readView(): ShotView {
  const view = readParam("view");
  if (view === "chat" || view === "appearance" || view === "pet" || view === "empty") return view;
  return "empty";
}

function readMood(): PetMood {
  const mood = readParam("mood");
  if (mood === "working" || mood === "sleeping" || mood === "idle") return mood;
  return "idle";
}

const BACKDROPS: Record<BrandThemeId, string> = {
  deadletter: deadletterBackdrop,
  kitty: kittyBackdrop,
  ultron: ultronBackdrop,
};

function Shell() {
  const { brandTheme } = useThemeMode();
  const view = readView();
  const mood = readMood();
  const [collapsed, setCollapsed] = useState(false);
  const desk = agentDeskFor(brandTheme);
  const now = new Date().toISOString();

  if (view === "pet") {
    return (
      <main className="shot-pet">
        <img className="shot-pet-bg" src={BACKDROPS[brandTheme]} alt="" />
        <div className="shot-pet-stage">
          <PetRig
            mood={mood}
            size="L"
            queuedCount={0}
            skin={brandTheme}
            onActivate={() => undefined}
            onPointerDown={() => undefined}
            onPointerMove={() => undefined}
            onPointerUp={() => undefined}
            onPointerLeave={() => undefined}
            onMouseMove={() => undefined}
            onDropFiles={() => undefined}
          />
        </div>
      </main>
    );
  }

  const settings = view === "appearance";
  return (
    <div
      className={`app-shell${collapsed ? " is-sidebar-collapsed" : ""} is-right-open`}
      style={
        {
          ["--left-w" as string]: `${collapsed ? 72 : 280}px`,
          ["--right-w" as string]: "320px",
          ["--agent-color" as string]: "#a8c7fa",
        } as CSSProperties
      }
    >
      <WindowTitlebar
        collapsed={collapsed}
        onToggleSidebar={() => setCollapsed((value) => !value)}
        onSearch={() => undefined}
        onError={() => undefined}
      />
      <div className="sp-body">
        <div className="sp-left">
          <DuoSidebar
            collapsed={collapsed}
            onToggleCollapsed={() => setCollapsed((value) => !value)}
            primaryNavItems={[
              {
                id: "chat",
                label: "Chat",
                tooltip: "Chat",
                icon: <MessageSquare size={16} />,
                onClick: () => undefined,
              },
              {
                id: "settings",
                label: "Settings",
                tooltip: "Settings",
                icon: <Settings2 size={16} />,
                onClick: () => undefined,
              },
            ]}
            moreNavItems={[
              {
                id: "security",
                label: "Security",
                tooltip: "Security",
                icon: <ShieldCheck size={16} />,
                onClick: () => undefined,
              },
            ]}
            activeNavId={settings ? "settings" : "chat"}
            shortcutMod="Ctrl+"
            bots={[
              { id: "ada", name: "Main", role: "Assistant", running: view === "chat" },
              { id: "demo", name: "Research", role: "Researcher" },
            ]}
            selectedBotId="ada"
            botQuery=""
            onBotQueryChange={() => undefined}
            onSelectBot={() => undefined}
            onNewBot={() => undefined}
            canCreateBot
            conversations={[
              {
                id: "c1",
                botId: "ada",
                title: view === "empty" ? "New chat" : "Assigned issues",
                createdAt: now,
                updatedAt: now,
                preview: view === "empty" ? "" : "Opening Linear",
              },
            ]}
            selectedConversationId="c1"
            onSelectConversation={() => undefined}
            onNewChat={() => undefined}
            accountName="UA"
            connected
            gatewayLabel="127.0.0.1:8787"
            connectOpen={false}
            onConnectOpenChange={() => undefined}
            connectPanel={null}
          />
        </div>
        <main className="sp-main chat-panel">
          {settings ? (
            <section className="messages memory-view settings-view">
              <PanelHeader
                title="Settings"
                subtitle="Everyday preferences. Deeper tools live under More in the library."
              />
              <article className="memory-entry settings-card">
                <h3>Appearance</h3>
                <p className="settings-copy">
                  Light or dark, plus color themes, chat wallpapers, and companion icons — all
                  stored on this device.
                </p>
                <ThemeToggle withLabel />
                <PersonalizationPickers />
              </article>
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
                  <button type="button" aria-label="Show agent panel">
                    <PanelRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </header>
              <div className="messages sp-scroll">
                {view === "empty" ? (
                  <Welcome botName="Main" disabled={false} onPick={() => undefined} />
                ) : (
                  <>
                    <ChatMessage
                      item={{
                        id: "u1",
                        role: "user",
                        content: "Open Linear and summarize my assigned issues.",
                      }}
                      index={0}
                      botName="Main"
                      onDecide={() => undefined}
                      onError={() => undefined}
                    />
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
                      item={{
                        id: "a1",
                        role: "assistant",
                        content:
                          "You have 4 assigned issues. Two are in progress, one is blocked on review, and one is ready to start.",
                      }}
                      index={1}
                      botName="Main"
                      onDecide={() => undefined}
                      onError={() => undefined}
                    />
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
        {!settings && (
          <aside className="sp-right" aria-label="Agent">
            <div className="sp-now">
              <div className="sp-agent-top">
                <span className="sp-agent-top-spacer" aria-hidden="true" />
                <span aria-hidden="true" />
                <button type="button" className="sp-agent-circle" aria-label="Hide agent panel">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <h2 className="sp-agent-title">Main</h2>
              <div className="sp-agent-scroll">
                <section className="sp-agent-section">
                  <div className="sp-agent-label">Computer</div>
                  <div className="sp-agent-card">
                    <div className="sp-agent-row sp-agent-row--computer">
                      <span className="sp-agent-row-copy">
                        <span className="sp-agent-row-title">Main&apos;s computer</span>
                        <span className="sp-agent-row-sub">
                          {view === "chat" ? "Awake" : "Asleep"}
                        </span>
                      </span>
                      <div className="sp-agent-thumb">
                        <div className="sp-stage">
                          <img src={desk} alt="" />
                        </div>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

const shotStyle = document.createElement("style");
shotStyle.textContent = `
  html:not(.shot-pet), html:not(.shot-pet) body, html:not(.shot-pet) #root { background: var(--bg-base); }
  html.shot-pet, html.shot-pet body, html.shot-pet #root { background: #050506; overflow: hidden; }
  .shot-pet { position: relative; width: 100vw; height: 100vh; overflow: hidden; }
  .shot-pet-bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; opacity: 0.55; }
  .shot-pet-stage { position: absolute; inset: 0; display: grid; place-items: center; }
  html.shot-pet .nimbus-kitty-button, html.shot-pet .nimbus-kitty { width: 460px; height: 460px; }
  html.shot-still * { animation: none !important; transition: none !important; }
`;
document.head.appendChild(shotStyle);
if (readView() === "pet") document.documentElement.classList.add("shot-pet");
document.documentElement.classList.add("shot-still");

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <ThemeController>
      <Shell />
    </ThemeController>,
  );
}
