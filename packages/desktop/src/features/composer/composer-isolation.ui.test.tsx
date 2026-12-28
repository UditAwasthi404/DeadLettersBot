import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef } from "react";
import { describe, expect, it } from "vitest";
import { LiveStage } from "../activity/LiveStage.tsx";
import { ChatTimeline } from "../chat/ChatTimeline.tsx";
import {
  chatTimelineRenders,
  liveStageRenders,
  resetRenderProbes,
  sidebarRenders,
} from "../chat/render-probe.ts";
import { Sidebar } from "../shell/Sidebar.tsx";
import { Composer } from "./Composer.tsx";

describe("composer typing isolation", () => {
  it("does not re-render the timeline, sidebar, or live stage while typing", async () => {
    resetRenderProbes();
    const items = [
      {
        id: "m1",
        role: "assistant" as const,
        content: "Hello from the agent",
        runId: "run-1",
      },
    ];

    function Harness() {
      const scrollRef = useRef<HTMLDivElement>(null);
      return (
        <div>
          <Sidebar
            collapsed={false}
            onToggleCollapsed={() => {}}
            primaryNavItems={[]}
            moreNavItems={[]}
            activeNavId="chat"
            shortcutMod="Ctrl"
            bots={[]}
            selectedBotId=""
            botQuery=""
            onBotQueryChange={() => {}}
            onSelectBot={() => {}}
            onNewBot={() => {}}
            canCreateBot={false}
            conversations={[]}
            accountName="You"
            connected
            gatewayLabel="127.0.0.1"
            connectOpen={false}
            onConnectOpenChange={() => {}}
            connectPanel={null}
          />
          <div ref={scrollRef}>
            <ChatTimeline
              items={items}
              scrollRef={scrollRef}
              stickToBottom
              botName="Agent"
              botId="bot-1"
              baseUrl="http://127.0.0.1:8787"
              token="token"
              onDecide={() => {}}
              onError={() => {}}
            />
          </div>
          <LiveStage caption="Watching the screen">
            <div>preview</div>
          </LiveStage>
          <Composer
            conversationId="c1"
            botId="bot-1"
            botName="Agent"
            connected
            token="token"
            baseUrl="http://127.0.0.1:8787"
            activeRun=""
            sendingPrompt={false}
            queuedFollowUp={null}
            composerSurface="chat"
            modelLabel="Default"
            mentionOptions={[]}
            lastUserText=""
            listening={false}
            voiceInterim=""
            voiceLevels={[]}
            onSurfaceChange={() => {}}
            onOpenModel={() => {}}
            onOpenAutomation={() => {}}
            onClearChat={() => {}}
            onSubmit={() => {}}
            onStop={() => {}}
            onQueueCancel={() => {}}
            onQueueSendNow={() => {}}
            onToggleVoice={() => {}}
            onError={() => {}}
          />
        </div>
      );
    }

    render(<Harness />);
    const timelineAfterMount = chatTimelineRenders.count;
    const sidebarAfterMount = sidebarRenders.count;
    const stageAfterMount = liveStageRenders.count;
    expect(timelineAfterMount).toBeGreaterThan(0);

    await userEvent.type(screen.getByLabelText("Message Agent"), "hello there");

    expect(screen.getByLabelText("Message Agent")).toHaveValue("hello there");
    expect(chatTimelineRenders.count).toBe(timelineAfterMount);
    expect(sidebarRenders.count).toBe(sidebarAfterMount);
    expect(liveStageRenders.count).toBe(stageAfterMount);
  });
});
