import { Theme } from "@radix-ui/themes";
import { type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { ArtifactPanel } from "./components/ArtifactPanel.tsx";
import { DuoSidebar } from "./components/DuoSidebar.tsx";
import { InspectorRunCard } from "./components/InspectorRunCard.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { OfflineBanner, TurnErrorCard } from "./components/ThreadStatus.tsx";
import { ComposerSuggest } from "./components/ComposerSuggest.tsx";
import { ComposerTray } from "./components/ComposerTray.tsx";
import { ChatMessage, type ChatMessageData } from "./components/ChatMessage.tsx";
import { FileCard } from "./components/FileCard.tsx";
import { LiveActivity } from "./components/LiveActivity.tsx";
import { Welcome } from "./components/Welcome.tsx";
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
import "./design/fixtures.css";
import "./design/live-steps.css";
import "./design/composer-paste.css";
import "./design/message-thread.css";
import "./design/artifact-panel.css";
import "./design/inspector-run.css";
import "./design/sidebar-rows.css";
import "./design/composer-send.css";
import "./design/onboarding.css";
import "./design/monochrome-tokens.css";

const SCENES = ["empty", "streaming", "long", "tools", "links", "error", "offline", "attachments", "inspector", "sidebar", "send", "onboard"] as const;

type Scene = (typeof SCENES)[number];

const LONG_PROMPT = [
  "What is the score of IND vs SL today?",
  "Also pull the toss, the current batter, the required rate, and the last three overs.",
  "If the match is washed out, say so in the first sentence.",
  "Compare it with the last time these teams met in this tournament.",
  "Keep the answer to a short table plus one sentence of context.",
  "Do not open a video. A scoreboard page is enough.",
  "If two sources disagree, show both numbers and say which one you trust.",
  "Mention the venue only if it is on the page.",
  "Skip ads and fantasy-points widgets.",
  "If the page is blocked, try a second scoreboard and then stop.",
  "I am reading this on a phone, so do not paste a raw HTML dump.",
  "End with the source name, not a bare URL.",
  "Include the toss winner and who chose to bat.",
  "Name the current batter and the not-out partner.",
  "Give the required rate to two decimal places.",
  "List the runs from each of the last three overs.",
  "If a wicket fell in those overs, name the batter.",
  "Stop after the table. Do not add a match preview.",
  "If the innings is over, say the result in one line.",
  "Prefer the official scoreboard when two pages differ.",
].join("\n");

const TOOL_STEPS: ChatMessageData[] = [
  {
    id: "t1",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "navigate", url: "https://www.espncricinfo.com/" }),
  },
  {
    id: "t2",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "snapshot", url: "https://www.espncricinfo.com/live" }),
  },
  {
    id: "t3",
    role: "tool",
    toolName: "SearchWeb",
    content: JSON.stringify({ query: "IND vs SL live score" }),
  },
];

function isScene(value: string | null): value is Scene {
  return SCENES.some((scene) => scene === value);
}

function noop() {}

function Thread({ children }: { children: ReactNode }) {
  return <div className="messages fixture-stage">{children}</div>;
}

function SceneBody({ scene }: { scene: Scene }) {
  if (scene === "empty") {
    return (
      <Thread>
        <Welcome botName="DeadLetterBot" disabled={false} onPick={noop} />
      </Thread>
    );
  }
  if (scene === "streaming") {
    return (
      <Thread>
        <ChatMessage
          item={{
            id: "u-stream",
            role: "user",
            content: "What is the score of IND vs SL today?",
            createdAt: new Date().toISOString(),
          }}
          index={0}
          botName="DeadLetterBot"
          onDecide={noop}
          onError={noop}
        />
        <LiveActivity
          label="Opening espncricinfo.com…"
          stepCount={2}
          steps={[
            {
              id: "s1",
              role: "tool",
              toolName: "SearchWeb",
              content: JSON.stringify({ query: "IND vs SL score" }),
            },
            {
              id: "s2",
              role: "tool",
              toolName: "SearchWeb result",
              content: JSON.stringify({ results: [{ title: "Live score" }] }),
              durationMs: 1200,
            },
            {
              id: "s3",
              role: "tool",
              toolName: "Computer",
              content: JSON.stringify({
                action: "navigate",
                url: "https://www.espncricinfo.com",
              }),
            },
          ]}
        />
      </Thread>
    );
  }
  if (scene === "long") {
    return (
      <Thread>
        <div className="day-divider">Today</div>
        <ChatMessage
          item={{
            id: "u-long",
            role: "user",
            content: LONG_PROMPT,
            createdAt: new Date().toISOString(),
          }}
          index={0}
          botName="DeadLetterBot"
          onDecide={noop}
          onEdit={noop}
          onError={noop}
        />
        <ChatMessage
          item={{
            id: "a-long",
            role: "assistant",
            content:
              "India are **142/3** after 28 overs. Sri Lanka need 87 from 22 overs. Source: ESPNcricinfo.",
            createdAt: new Date().toISOString(),
          }}
          index={1}
          botName="DeadLetterBot"
          heading
          onDecide={noop}
          onError={noop}
        />
      </Thread>
    );
  }
  if (scene === "tools") {
    return (
      <div className="fixture-split">
      <Thread>
        <ChatMessage
          item={{
            id: "u-tools",
            role: "user",
            content: "What is the score of IND vs SL today?",
            createdAt: new Date().toISOString(),
          }}
          index={0}
          botName="DeadLetterBot"
          onDecide={noop}
          onError={noop}
        />
        <ActivityGroup steps={TOOL_STEPS} status="done" durationMs={19_000} defaultOpen />
        <ChatMessage
          item={{
            id: "a-tools",
            role: "assistant",
            content:
              "India are **142/3** after 28 overs. [1] Sri Lanka need 87 from 22 overs.\n\n| | Score | Overs |\n| --- | --- | --- |\n| India | 142/3 | 28.0 |\n| Sri Lanka | target 229 | — |",
            createdAt: new Date().toISOString(),
          }}
          index={2}
          botName="DeadLetterBot"
          heading
          sources={[
            {
              title: "Live score",
              url: "https://www.espncricinfo.com/live",
              host: "espncricinfo.com",
            },
          ]}
          canOpenSteps
          onDecide={noop}
          onError={noop}
        />
        <FileCard
          file={{
            name: "ind-sl-score.pdf",
            path: "/home/agent/ind-sl-score.pdf",
            sizeBytes: 48211,
            mimeType: "application/pdf",
            attachmentId: "22222222-2222-2222-2222-222222222222",
          }}
          baseUrl=""
          token=""
          botId=""
          onError={noop}
        />
      </Thread>
      <ArtifactPanel
        file={{
          name: "ind-sl-score.md",
          path: "/home/agent/ind-sl-score.md",
          sizeBytes: 128,
          mimeType: "text/markdown",
          attachmentId: "33333333-3333-3333-3333-333333333333",
        }}
        baseUrl=""
        token=""
        botId=""
        previewText={"# Score\n\nIndia are **142/3** after 28 overs.\n\nSource: ESPNcricinfo."}
        onClose={noop}
        onError={noop}
        onNotice={noop}
      />
      </div>
    );
  }
  if (scene === "onboard") {
    return (
      <div className="fixture-onboard">
        <Onboarding
          step={3}
          gatewayLabel="127.0.0.1:8787"
          connected
          agentName="Kitty"
          busy={false}
          onAgentName={noop}
          onContinue={noop}
          onCreateAgent={noop}
          onPickTask={noop}
          onSkip={noop}
        />
      </div>
    );
  }
  if (scene === "send") {
    return (
      <div className="fixture-send">
        <form className="composer is-ready">
          <div className="composer-footer">
            <button type="button" className="primary" aria-label="Send message">
              <span className="composer-send-glyph">
                <span className="glyph composer-glyph-send">↑</span>
                <span className="glyph composer-glyph-stop">■</span>
              </span>
            </button>
          </div>
        </form>
        <form className="composer">
          <div className="composer-footer">
            <button type="button" className="primary is-stop" aria-label="Stop run">
              <span className="composer-send-glyph">
                <span className="glyph composer-glyph-send">↑</span>
                <span className="glyph composer-glyph-stop">■</span>
              </span>
            </button>
          </div>
        </form>
      </div>
    );
  }
  if (scene === "sidebar") {
    const stamp = new Date().toISOString();
    return (
      <div className="fixture-sidebar">
        <DuoSidebar
          collapsed={false}
          onToggleCollapsed={noop}
          primaryNavItems={[
            {
              id: "chat",
              label: "Chat",
              tooltip: "Chat",
              icon: <span aria-hidden="true">C</span>,
              onClick: noop,
            },
          ]}
          moreNavItems={[]}
          activeNavId="chat"
          shortcutMod="Ctrl+"
          bots={[
            { id: "bot", name: "DeadLetterBot", role: "agent", running: true },
            { id: "bot-2", name: "Research", role: "agent" },
          ]}
          selectedBotId="bot"
          botQuery="score"
          onBotQueryChange={noop}
          onSelectBot={noop}
          onNewBot={noop}
          canCreateBot={false}
          conversations={[
            {
              id: "chat-1",
              botId: "bot",
              title: "Score IND vs SL today",
              createdAt: stamp,
              updatedAt: stamp,
              preview: "India are 142/3 after 28 overs",
            },
          ]}
          selectedConversationId=""
          runningConversationId="chat-1"
          unreadIds={["chat-1"]}
          sectionLabel="Chat"
          onNewChat={noop}
          onRenameConversation={noop}
          onDeleteConversation={noop}
          accountName="You"
          connected
          gatewayLabel="127.0.0.1:8787"
          connectOpen={false}
          onConnectOpenChange={noop}
          connectPanel={null}
        />
      </div>
    );
  }
  if (scene === "inspector") {
    return (
      <div className="fixture-inspector">
        <InspectorRunCard
          running
          paused={false}
          title="What is the score of IND vs SL today?"
          meta="Working 0:42 · 3 of 4 steps · grok-4"
          onStop={noop}
          onTogglePause={noop}
        />
        <InspectorRunCard
          running={false}
          paused={false}
          title="What is the score of IND vs SL today?"
          meta="Finished · 0:19 · 3 steps · grok-4"
          onStop={noop}
          onTogglePause={noop}
          onSaveRoutine={noop}
          onScheduleDaily={noop}
          onHideSuggestions={noop}
        />
      </div>
    );
  }
  if (scene === "links") {
    return (
      <Thread>
        <ChatMessage
          item={{
            id: "u-links",
            role: "user",
            content: "On this PC, open https://news.ycombinator.com in Chrome.",
            createdAt: new Date().toISOString(),
          }}
          index={0}
          botName="DeadLetterBot"
          onDecide={noop}
          onError={noop}
        />
        <ActivityGroup steps={TOOL_STEPS} status="done" durationMs={19_000} defaultOpen />
        <ChatMessage
          item={{
            id: "a-links",
            role: "assistant",
            content:
              "I read [Hacker News](https://news.ycombinator.com) and the [comments](https://news.ycombinator.com/item?id=1).\n\nThe reference is `https://en.wikipedia.org/wiki/Hacker_News`.",
            createdAt: new Date().toISOString(),
          }}
          index={2}
          botName="DeadLetterBot"
          heading
          onDecide={noop}
          onError={noop}
        />
      </Thread>
    );
  }
  if (scene === "error") {
    return (
      <Thread>
        <ChatMessage
          item={{
            id: "u-err",
            role: "user",
            content: "What is the score of IND vs SL today?",
            createdAt: new Date().toISOString(),
          }}
          index={0}
          botName="DeadLetterBot"
          onDecide={noop}
          onError={noop}
        />
        <TurnErrorCard
          message="The scoreboard page blocked the browser. Retry uses a second source."
          onRetry={noop}
          onDismiss={noop}
        />
      </Thread>
    );
  }
  if (scene === "offline") {
    return (
      <Thread>
        <OfflineBanner />
        <Welcome botName="DeadLetterBot" disabled onPick={noop} />
      </Thread>
    );
  }
  return (
    <Thread>
      <div className="fixture-composer">
        <ComposerTray
          chips={[
            {
              id: "img",
              name: "screenshot.png",
              mimeType: "image/png",
              sizeBytes: 120000,
              uri: "",
              kind: "image",
              status: "ready",
            },
            {
              id: "file",
              name: "notes.txt",
              mimeType: "text/plain",
              sizeBytes: 2048,
              uri: "uri",
              kind: "file",
              status: "ready",
            },
            {
              id: "paste",
              name: "Pasted text · 412 lines",
              mimeType: "text/plain",
              sizeBytes: 5000,
              uri: "",
              kind: "text",
              text: "A long pasted prompt.",
              lineCount: 412,
              status: "ready",
            },
          ]}
          onRemove={noop}
          onEditText={noop}
        />
        <div className="composer" style={{ position: "relative", marginTop: 16 }}>
          <ComposerSuggest
            items={[
              { id: "routine", label: "Routine", hint: "Open routines", insert: "" },
              { id: "computer", label: "Computer", hint: "Run this on the computer", insert: "" },
              { id: "model", label: "Model", hint: "Choose the model", insert: "" },
              { id: "clear", label: "Clear", hint: "Clear this chat", insert: "" },
            ]}
            selected={1}
            onChoose={noop}
            onHover={noop}
          />
          <p>Message DeadLetterBot</p>
        </div>
      </div>
    </Thread>
  );
}

function Fixtures() {
  const params = new URLSearchParams(window.location.search);
  const requested = params.get("scene");
  const [scene, setScene] = useState<Scene>(isScene(requested) ? requested : "empty");
  return (
    <main className="fixture-app" data-scene={scene}>
      <nav className="fixture-nav" aria-label="Fixture scenes">
        {SCENES.map((item) => (
          <button
            key={item}
            type="button"
            className={item === scene ? "is-active" : ""}
            onClick={() => setScene(item)}
          >
            {item}
          </button>
        ))}
      </nav>
      <SceneBody scene={scene} />
    </main>
  );
}

const theme =
  new URLSearchParams(window.location.search).get("theme") === "light" ? "light" : "dark";
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;
const palette = new URLSearchParams(window.location.search).get("palette") ?? "monochrome";
document.documentElement.dataset.palette = palette;
const monochrome = palette === "monochrome";

const root = document.getElementById("root");
if (!root) throw new Error("root mount node is missing");
createRoot(root).render(
  <Theme
    appearance={theme}
    accentColor={monochrome ? "gray" : "indigo"}
    grayColor={monochrome ? "gray" : undefined}
    hasBackground={false}
  >
    <Fixtures />
  </Theme>,
);
