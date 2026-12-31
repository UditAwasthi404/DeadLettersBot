import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Composer } from "./Composer.tsx";
import { caretStretch, follow, shouldFlowInsert, textEdit } from "./composer-flow.ts";

describe("composer flow math", () => {
  it("finds a short insertion and eases toward the caret", () => {
    expect(textEdit("hel", "hell")).toEqual({ index: 3, inserted: "l", removed: "" });
    expect(shouldFlowInsert(textEdit("hel", "hell"))).toBe(true);
    expect(shouldFlowInsert(textEdit("", "pasted sentence that is long"))).toBe(false);
    expect(follow(0, 10, 18)).toBeGreaterThan(5);
    expect(follow(0, 10, 18)).toBeLessThan(10);
    expect(caretStretch(20)).toBe(6.4);
  });
});

describe("composer flow field", () => {
  it("keeps the typed value and paints the same text in the flow layer", async () => {
    render(
      <Composer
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
      />,
    );
    const field = screen.getByLabelText("Message Agent");
    await userEvent.type(field, "flow");
    expect(field).toHaveValue("flow");
    const mirror = field.closest(".composer-flow")?.querySelector(".composer-flow-mirror");
    expect(mirror?.textContent).toContain("flow");
  });
});
