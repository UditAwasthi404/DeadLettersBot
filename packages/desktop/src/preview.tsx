import { ArrowUp, Link2, MessageSquare, Mic, Plus, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import { AgentScreen } from "./components/AgentScreen.tsx";
import type { ChatMessageData } from "./components/ChatMessage.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { TranscriptView } from "./components/TranscriptView.tsx";
import { ThemeController } from "./theme.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./shell.css";
import "./components.css";
import "./grok.css";
import "./duo.css";
import "./sidebar.css";

const tools: ChatMessageData[] = [
  {
    id: "t1",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "navigate", url: "https://example.com" }, null, 2),
  },
  {
    id: "t2",
    role: "tool",
    toolName: "Computer result",
    content: JSON.stringify({ ok: true, url: "https://example.com", modality: "text" }, null, 2),
    modality: "text",
    thumbnail:
      "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABQEBAQEAAAAAAAAAAAAAAAAAAAMFEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAtAFAAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AhgIsMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB//9k=",
  },
];

const items: ChatMessageData[] = [
  {
    id: "u1",
    role: "user",
    content: "Open the contact page, dismiss the banner, and send a short note.",
  },
  ...tools,
  {
    id: "a1",
    role: "assistant",
    content: "Sent. The page now says thanks, and the cookie banner is gone.",
  },
];

function Preview() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [presentation, setPresentation] = useState<"docked" | "expanded" | "fullscreen">("docked");
  const [paneOpen, setPaneOpen] = useState(true);
  const [collapsed, setCollapsed] = useState(false);
  const [activeNav, setActiveNav] = useState("chat");
  const [botId, setBotId] = useState("ada");
  const [botQuery, setBotQuery] = useState("");

  return (
    <ThemeController>
      <div className="app-shell" style={{ height: "100vh" }}>
        <DuoSidebar
          collapsed={collapsed}
          onToggleCollapsed={() => setCollapsed((value) => !value)}
          navItems={[
            {
              id: "chat",
              label: "Chat",
              tooltip: "Chat",
              icon: <MessageSquare className="glyph" aria-hidden="true" />,
              onClick: () => setActiveNav("chat"),
            },
            {
              id: "memory",
              label: "Memory",
              tooltip: "Memory",
              icon: <Sparkles className="glyph" aria-hidden="true" />,
              onClick: () => setActiveNav("memory"),
            },
            {
              id: "connectors",
              label: "Connectors",
              tooltip: "Connectors",
              icon: <Link2 className="glyph" aria-hidden="true" />,
              onClick: () => setActiveNav("connectors"),
            },
          ]}
          activeNavId={activeNav}
          shortcutMod="Ctrl+"
          bots={[
            { id: "ada", name: "Ada", role: "Assistant" },
            { id: "research", name: "Research", role: "Researcher" },
          ]}
          selectedBotId={botId}
          botQuery={botQuery}
          onBotQueryChange={setBotQuery}
          onSelectBot={setBotId}
          onNewBot={() => {}}
          onDeleteBot={(id) => setBotId((current) => (current === id ? "research" : current))}
          canCreateBot
          canDeleteBot
          accountName="UA"
          connected
          gatewayLabel="127.0.0.1:8787"
          connectOpen={false}
          onConnectOpenChange={() => {}}
          connectPanel={<p>Gateway settings</p>}
        />
        <main className={paneOpen ? "chat-panel has-computer-dock" : "chat-panel"}>
          <header className="chat-header">
            <div className="chat-identity">
              <div className="chat-pill">
                <AgentAvatar name="Ada" size="sm" />
                <strong>Ada</strong>
              </div>
              <p className="chat-caption">Assistant · working through the contact page</p>
            </div>
            <button type="button" className="share-pill">
              Share
            </button>
          </header>
          <div className="messages" ref={scrollRef}>
            <TranscriptView
              items={items}
              scrollRef={scrollRef}
              stickToBottom
              botName="Ada"
              onDecide={() => {}}
              onError={() => {}}
            />
          </div>
          <form className="composer">
            <button type="button" className="composer-icon" aria-label="Attach">
              <Plus size={16} aria-hidden="true" />
            </button>
            <textarea rows={1} readOnly value="" placeholder="Message Ada" />
            <div className="composer-footer">
              <button type="button" className="composer-icon" aria-label="Voice">
                <Mic size={16} aria-hidden="true" />
              </button>
              <button type="button" className="primary" aria-label="Send">
                <ArrowUp size={16} aria-hidden="true" />
              </button>
            </div>
          </form>
          {paneOpen && (
            <AgentScreen
              mode="view"
              presentation={presentation}
              onPresentationChange={setPresentation}
              phase="live"
              botName="Ada"
              modelLabel="xai · grok-4"
              status="Clicking Accept cookies"
              canStop
              onStop={() => {}}
              error=""
              interactive={false}
              planSteps={[
                { id: "1", title: "Open the contact page", state: "completed" },
                { id: "2", title: "Dismiss the cookie banner", state: "running" },
                { id: "3", title: "Send the note", state: "pending" },
              ]}
              stepProgress={{ step: 3, stepBudget: 12 }}
              timeline={[
                { id: "e1", title: "Looking at the screen", time: "10:41", tone: "accent" },
              ]}
              canvasRef={() => {}}
              onRetry={() => {}}
              onClose={() => setPaneOpen(false)}
              onSetMode={() => {}}
              onReturnControl={() => {}}
              onTogglePause={() => {}}
            />
          )}
        </main>
      </div>
    </ThemeController>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Preview />);
