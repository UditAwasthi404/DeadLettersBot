import type { ModelMessage } from "@agentos/shared";
import type { ModelImage } from "@agentos/shared";
import type { ModelMessage as AIModelMessage, Tool, ToolSet } from "ai";
import { tool } from "ai";
import type { InferenceTool } from "./session.ts";

function imageParts(images: ModelImage[] | undefined) {
  return (images ?? []).slice(0, 2).map((image) => ({
    type: "file" as const,
    mediaType: image.mediaType,
    data: { type: "data" as const, data: image.data },
  }));
}

export function toCoreMessages(messages: ModelMessage[]): AIModelMessage[] {
  return messages.map((m): AIModelMessage => {
    if (m.role === "tool") {
      const images = imageParts(m.images).slice(0, 1);
      return {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: m.toolCallId ?? "",
            toolName: m.name ?? "",
            output: images.length
              ? {
                  type: "content" as const,
                  value: [{ type: "text" as const, text: m.content }, ...images],
                }
              : { type: "text" as const, value: m.content },
          },
        ],
      };
    }
    if (m.role === "assistant" && m.toolCalls?.length) {
      return {
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...m.toolCalls.map((tc) => ({
            type: "tool-call" as const,
            toolCallId: tc.id,
            toolName: tc.name,
            input: tc.args,
          })),
        ],
      };
    }
    const images = imageParts(m.images);
    if ((m.role === "user" || m.role === "assistant") && images.length) {
      return {
        role: m.role,
        content: [{ type: "text" as const, text: m.content }, ...images],
      };
    }
    return {
      role: m.role as "system" | "user" | "assistant",
      content: m.content,
    };
  });
}

export function toToolSet(tools: InferenceTool[] | undefined): ToolSet | undefined {
  if (!tools?.length) return undefined;
  const set: Record<string, Tool> = {};
  for (const t of tools) {
    set[t.name] = tool({
      description: t.description,
      inputSchema: t.parameters,
    });
  }
  return set;
}
