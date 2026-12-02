import { Theme } from "@radix-ui/themes";
import { ArrowUp, LayoutGrid, Mic, PanelLeft, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AgentAvatar } from "./components/AgentAvatar.tsx";
import { AgentScreen } from "./components/AgentScreen.tsx";
import { BotRow } from "./components/BotRow.tsx";
import type { ChatMessageData } from "./components/ChatMessage.tsx";
import { TranscriptView } from "./components/TranscriptView.tsx";
import "@radix-ui/themes/styles.css";
import "./style.css";
import "./design/tokens.css";
import "./shell.css";
import "./components.css";
import "./grok.css";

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

const shortItems: ChatMessageData[] = [
  {
    id: "u1",
    role: "user",
    content: "Open the contact page, dismiss the banner, and send a short note.",
  },
  ...tools,
  {
    id: "a1",
    role: "assistant",
    content:
      "Sent. The page now says thanks, and the cookie banner is gone.\n\n- Chat stays in one quiet column\n- The computer opens from the card on the right",
  },
];

const longNote = [
  "Rewrite the onboarding note so it sounds calm and specific.",
  "Mention that the form accepts a name, an email, and a short message,",
  "that the cookie banner has to go before the fields can be typed in,",
  "and that the confirmation should quote the address back.",
  "Keep the paragraphs short enough to scan.",
].join(" ");

const longItems: ChatMessageData[] = [
  { id: "u1", role: "user", content: longNote },
  ...tools,
  {
    id: "a1",
    role: "assistant",
    content: [
      "Sent. The page now says thanks, and the cookie banner is gone.",
      "",
      "The handler that filled the form looks like this:",
      "",
      "```ts",
      "export function submit(note: string) {",
      "  const field = document.querySelector('#message');",
      "  if (!field) return false;",
      "  field.value = note;",
      "  return true;",
      "}",
      "```",
      "",
      "- Dismissed the cookie banner",
      "- Typed the note into the message field",
      "- Confirmed the thanks state",
      "",
      "**Done.** The confirmation quotes ada@example.com back.",
    ].join("\n"),
  },
  {
    id: "u2",
    role: "user",
    content: "Also check the billing page and tell me whether the invoice button is the real one.",
  },
  {
    id: "t7",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "click", query: "Billing" }, null, 2),
  },
  {
    id: "t8",
    role: "tool",
    toolName: "Computer result",
    content: JSON.stringify({ ok: true, verified: true }, null, 2),
  },
  {
    id: "t9",
    role: "tool",
    toolName: "Computer",
    content: JSON.stringify({ action: "click", query: "Pay invoice" }, null, 2),
  },
  {
    id: "t10",
    role: "tool",
    toolName: "Computer result",
    content: JSON.stringify({ ok: true, message: "Invoice page opened" }, null, 2),
  },
  {
    id: "a2",
    role: "assistant",
    content:
      "The real control is **Pay invoice**. The banner button is a different target, so I left it alone.",
  },
];

const long = new URLSearchParams(window.location.search).has("long");
const items = long ? longItems : shortItems;
const agents: Array<[string, boolean]> = long
  ? [
      ["Ada", true],
      ["Research", false],
      ["Inbox", false],
      ["Notes", false],
      ["Ops", false],
    ]
  : [
      ["Ada", true],
      ["Research", false],
      ["Inbox", false],
    ];

function Preview() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [presentation, setPresentation] = useState<"docked" | "expanded" | "fullscreen">("docked");
  const [paneOpen, setPaneOpen] = useState(true);
  const stress = new URLSearchParams(window.location.search).has("stress");
  const modelLabel = stress ? "xai · grok-4-fast-reasoning-very-long-name" : "xai · grok-4";
  const planSteps = stress
    ? [
        {
          id: "1",
          title: "Open the contact page and dismiss every cookie banner before typing",
          state: "completed" as const,
        },
        {
          id: "2",
          title: "Find the real invoice control instead of the banner button",
          state: "running" as const,
        },
        { id: "3", title: "Send the note", state: "pending" as const },
        { id: "4", title: "Check the confirmation quotes the address", state: "pending" as const },
        { id: "5", title: "Save a screenshot of the thanks state", state: "pending" as const },
        { id: "6", title: "Return to the inbox", state: "pending" as const },
      ]
    : [
        { id: "1", title: "Open the contact page", state: "completed" as const },
        { id: "2", title: "Dismiss the cookie banner", state: "running" as const },
        { id: "3", title: "Send the note", state: "pending" as const },
      ];
  return (
    <Theme appearance="dark" accentColor="gray" radius="large">
      <div className="app-shell is-sidebar-collapsed" style={{ height: "100vh" }}>
        <aside className="sidebar">
          <button type="button" className="rail-btn" aria-label="Sidebar">
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          <div className="roster">
            {agents.map(([name, selected]) => (
              <BotRow
                key={name}
                name={name}
                {...{ role: "Assistant" }}
                selected={selected}
                onClick={() => {}}
              />
            ))}
          </div>
          <div className="roster-head">
            <button type="button" className="rail-btn" aria-label="New bot">
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="sidebar-footer">
            <button type="button" className="rail-btn" aria-label="Apps">
              <LayoutGrid size={16} aria-hidden="true" />
            </button>
            <b className="rail-initials">UA</b>
          </div>
        </aside>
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
              modelLabel={modelLabel}
              status="Clicking Accept cookies"
              canStop
              onStop={() => {}}
              error=""
              interactive={false}
              planSteps={planSteps}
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
    </Theme>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Preview />);
