import { type RefObject, memo } from "react";
import type { ChatMessageData } from "../../components/ChatMessage.tsx";
import { TranscriptView } from "../../components/TranscriptView.tsx";
import { chatTimelineRenders } from "./render-probe.ts";

export type ChatTimelineProps = {
  items: readonly ChatMessageData[];
  scrollRef: RefObject<HTMLDivElement | null>;
  stickToBottom: boolean;
  botName: string;
  botId: string;
  baseUrl: string;
  token: string;
  mood?: import("../../pet/types.ts").PetMood;
  workingLabel?: string;
  activeRunId?: string;
  turnDurationMs?: number;
  turnStopped?: boolean;
  onDecide: (item: ChatMessageData, decision: "allow_once" | "always_allow" | "deny") => void;
  onEdit?: (item: ChatMessageData) => void;
  onRetry?: (text: string) => void;
  onRoutine?: (text: string) => void;
  onOpenFile?: (file: NonNullable<ChatMessageData["file"]>) => void;
  onNotice?: (message: string) => void;
  onError: (error: unknown) => void;
};

function ChatTimelineView(props: ChatTimelineProps) {
  chatTimelineRenders.count += 1;
  return <TranscriptView {...props} />;
}

export const ChatTimeline = memo(ChatTimelineView);
