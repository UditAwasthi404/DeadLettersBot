import { Theme } from "@radix-ui/themes";
import { useRef } from "react";
import { createRoot } from "react-dom/client";
import { AgentScreen } from "./components/AgentScreen.tsx";
import { BotRow } from "./components/BotRow.tsx";
import type { ChatMessageData } from "./components/ChatMessage.tsx";
import { TranscriptView } from "./components/TranscriptView.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./shell.css";
import "./components.css";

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
    content: JSON.stringify({ ok: true, url: "https://example.com" }, null, 2),
  },
  {
    id: "t3",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "click", query: "Accept cookies" }, null, 2),
  },
  {
    id: "t4",
    role: "tool",
    toolName: "Computer result",
    content: JSON.stringify({ ok: true, verified: true }, null, 2),
  },
  {
    id: "t5",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "type", query: "Email", text: "ada@example.com" }, null, 2),
  },
  {
    id: "t6",
    role: "tool",
    toolName: "Computer result",
    content: JSON.stringify({ ok: true, typedCharacters: 15 }, null, 2),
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
  return (
    <Theme appearance="dark" accentColor="teal" radius="large">
      <div className="app-shell" style={{ height: "100vh" }}>
        <aside className="sidebar">
          <div className="sidebar-label">Agents</div>
          {[
            ["Ada", "Assistant", true],
            ["Research", "Browser", false],
            ["Inbox", "Mail", false],
          ].map(([name, job, selected]) => (
            <BotRow
              key={name}
              name={name}
              {...{ role: job }}
              selected={selected}
              onClick={() => {}}
            />
          ))}
        </aside>
        <main className="chat-panel has-computer-dock">
          <header className="chat-header">
            <div className="header-leading">
              <div className="title-block">
                <strong>Ada</strong>
                <span>Assistant</span>
              </div>
            </div>
            <span className="chat-status">Working · 3/12</span>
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
            <textarea rows={1} readOnly value="" placeholder="Message Ada" />
            <div className="composer-footer">
              <span>Enter to send</span>
            </div>
          </form>
        </main>
        <AgentScreen
          mode="view"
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
          timeline={[{ id: "e1", title: "Looking at the screen", time: "10:41", tone: "accent" }]}
          canvasRef={() => {}}
          onRetry={() => {}}
          onClose={() => {}}
          onSetMode={() => {}}
          onReturnControl={() => {}}
          onTogglePause={() => {}}
        />
      </div>
    </Theme>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Preview />);
