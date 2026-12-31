import { Theme } from "@radix-ui/themes";
import { type ReactNode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ActivityGroup } from "./components/ActivityGroup.tsx";
import { ArtifactPanel } from "./components/ArtifactPanel.tsx";
import { ChatMessage, type ChatMessageData } from "./components/ChatMessage.tsx";
import { ComposerSuggest } from "./components/ComposerSuggest.tsx";
import { ComposerTray } from "./components/ComposerTray.tsx";
import { BotRail, type RailBot } from "./components/BotRail.tsx";
import type { ConnectorItem } from "./features/app-runtime.tsx";
import { ConnectorCatalog } from "./features/connectors/ConnectorCatalog.tsx";
import { Bookmark, ListChecks, ShieldCheck } from "./design/icons/index.ts";
import { WorkspaceSettings } from "./features/settings/WorkspaceSettings.tsx";
import { FileCard } from "./components/FileCard.tsx";
import { InspectorRunCard } from "./components/InspectorRunCard.tsx";
import { LiveActivity } from "./components/LiveActivity.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { OfflineBanner, TurnErrorCard } from "./components/ThreadStatus.tsx";
import { Welcome } from "./components/Welcome.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./design/dlb-layout.css";
import "./design/dlb-theme.css";
import "./shell.css";
import "./design/window-chrome.css";
import "./components.css";
import "./sidebar.css";
import "./design/fixtures.css";
import "./design/live-steps.css";
import "./design/composer-paste.css";
import "./design/message-thread.css";
import "./design/artifact-panel.css";
import "./design/inspector-run.css";
import "./design/sidebar-rows.css";
import "./design/composer-send.css";
import "./design/onboarding.css";
import "./design/product.css";
import "./design/dlb-theme.css";
import "./design/obsidian.css";
import "./design/bot-rail.css";
import "./design/connectors.css";
import "./design/obsidian-soft.css";
import "./design/obsidian-motion.css";

const SCENES = [
  "empty",
  "streaming",
  "long",
  "tools",
  "links",
  "error",
  "offline",
  "attachments",
  "inspector",
  "sidebar",
  "connectors",
  "send",
  "onboard",
] as const;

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

function SidebarFixture() {
  const [selected, setSelected] = useState("bot");
  const [bots, setBots] = useState<RailBot[]>([
    { id: "bot", name: "DeadLetterBot", role: "agent", running: true, hostMaster: true },
    { id: "bot-2", name: "Research", role: "agent", unread: true },
    { id: "bot-3", name: "Inbox", role: "agent" },
  ]);
  const stamp = new Date().toISOString();
  const add = () =>
    setBots((rows) => [...rows, { id: `bot-${rows.length + 1}`, name: "New bot", role: "agent" }]);
  const patch = (id: string, next: Partial<RailBot>) =>
    setBots((rows) => rows.map((row) => (row.id === id ? { ...row, ...next } : row)));
  const props = {
    pages: [
      { id: "memory", label: "Memory", hint: "Facts your bots remember", icon: <Bookmark className="glyph" />, onOpen: noop },
      { id: "automation", label: "Automations", hint: "Skills and scheduled routines", icon: <ListChecks className="glyph" />, onOpen: noop },
      { id: "security", label: "Security", hint: "Approval rules and permissions", icon: <ShieldCheck className="glyph" />, onOpen: noop },
    ],
    bots,
    selectedBotId: selected,
    canManageBots: true,
    onSelectBot: setSelected,
    onNewBot: add,
    onRenameBot: (id: string, name: string) => patch(id, { name }),
    onSetMaster: (id: string, hostMaster: boolean) => patch(id, { hostMaster }),
    onDeleteBot: (id: string) => setBots((rows) => rows.filter((row) => row.id !== id)),
    onTogglePin: (id: string) => patch(id, { pinned: !bots.find((row) => row.id === id)?.pinned }),
    onReorder: noop,
    onClearHistory: noop,
    messages: [
      { id: "m1", role: "assistant", content: "India are 142/3 after 28 overs.", createdAt: stamp },
    ],
    onOpenMessage: noop,
    accountName: "You",
    connected: true,
    gatewayLabel: "127.0.0.1:8787",
    connection: null,
  };
  return (
    <div className="fixture-rail">
      <BotRail
        bots={bots}
        selectedBotId={selected}
        shortcutMod="Ctrl+"
        canCreateBot
        onSelectBot={setSelected}
        onNewBot={add}
        onOpenConnectors={noop}
        onOpenSettings={noop}
      />
      <section className="messages memory-view settings-view dlb-settings-drawer has-workspace">
        <WorkspaceSettings {...props} filter="" placement="top" />
        <WorkspaceSettings {...props} filter="" placement="bottom" />
      </section>
    </div>
  );
}

function ConnectorsFixture() {
  const [items, setItems] = useState<ConnectorItem[]>([
    { service: "github", scopes: [], expiresAt: null, connectedAt: "2026-12-30T10:00:00Z", account: "octo" },
  ]);
  const add = (service: string, account?: string) =>
    setItems((rows) => [
      ...rows,
      { service, scopes: [], expiresAt: null, connectedAt: new Date().toISOString(), account },
    ]);
  return (
    <section className="messages memory-view">
      <ConnectorCatalog
        items={items}
        onConnect={async (service) => add(service)}
        onConnectToken={async (service, credentials) => {
          if (credentials.token === "bad") throw new Error("These credentials were rejected.");
          add(service, "demo");
        }}
        onDisconnect={(service) => setItems((rows) => rows.filter((row) => row.service !== service))}
      />
    </section>
  );
}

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
          dockerAvailable
          detectLocal={async () => ({ ok: false, reason: "no_ollama" })}
          probeKey={async () => ({ ok: true, provider: "openai", model: "gpt-4.1-mini" })}
          onSkip={noop}
          onComplete={noop}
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
  if (scene === "sidebar") return <SidebarFixture />;
  if (scene === "connectors") return <ConnectorsFixture />;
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
document.documentElement.dataset.look =
  new URLSearchParams(window.location.search).get("look") === "classic" ? "classic" : "obsidian";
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
