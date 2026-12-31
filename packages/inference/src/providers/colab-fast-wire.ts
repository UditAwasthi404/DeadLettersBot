/**
 * Qwen4 Chat Completions wire fixes the OpenAI SDK does not cover.
 * SGLang returns thinking in `reasoning_content`. The chat parser drops that
 * field, and assistant history is sent back without it. This fetch wrapper
 * records reasoning from the raw response and puts it back on the next request
 * so `preserve_thinking` can keep the earlier turn. It also adds SGLang `top_k`.
 * The response body is passed through as it arrives so streaming is not buffered.
 */

const MAX_REASONING = 500;

const reasoningByKey = new Map<string, string>();

interface WireToolCall {
  id?: string;
}

interface WireMessage {
  role?: string;
  content?: unknown;
  tool_calls?: WireToolCall[];
  reasoning_content?: string | null;
}

function remember(key: string, reasoning: string): void {
  if (!key || !reasoning) return;
  reasoningByKey.delete(key);
  reasoningByKey.set(key, reasoning);
  if (reasoningByKey.size > MAX_REASONING) {
    const oldest = reasoningByKey.keys().next().value;
    if (oldest !== undefined) reasoningByKey.delete(oldest);
  }
}

function contentKey(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  return JSON.stringify(content);
}

function messageKey(message: WireMessage): string {
  const ids = (message.tool_calls ?? []).map((call) => call.id ?? "").filter(Boolean);
  if (ids.length) return `tools:${ids.join(",")}`;
  return `text:${contentKey(message.content)}`;
}

export function resetColabFastReasoning(): void {
  reasoningByKey.clear();
}

export function rememberColabFastReasoning(key: string, reasoning: string): void {
  remember(key, reasoning);
}

function samplingTopK(): number {
  return 20;
}

/** Add SGLang sampling fields and restore preserved reasoning on assistant turns. */
export function prepareColabFastRequest(body: string, reasoningEffort: string | undefined): string {
  let parsed: {
    messages?: WireMessage[];
    top_k?: number;
    reasoning_effort?: string;
    chat_template_kwargs?: Record<string, unknown>;
  };
  try {
    parsed = JSON.parse(body) as typeof parsed;
  } catch {
    return body;
  }
  if (parsed.top_k === undefined) parsed.top_k = samplingTopK();
  const thinkingOff = !reasoningEffort || reasoningEffort === "none" || reasoningEffort === "off";
  parsed.chat_template_kwargs = {
    ...(parsed.chat_template_kwargs ?? {}),
    preserve_thinking: !thinkingOff,
    // The notebook defaults the server to thinking off. A request that turns
    // thinking back on has to say so, or that server default wins.
    enable_thinking: !thinkingOff,
  };
  if (thinkingOff && parsed.reasoning_effort === undefined) parsed.reasoning_effort = "none";
  if (Array.isArray(parsed.messages) && !thinkingOff) {
    for (const message of parsed.messages) {
      if (message.role !== "assistant" || message.reasoning_content) continue;
      const saved = reasoningByKey.get(messageKey(message));
      if (saved) message.reasoning_content = saved;
    }
  }
  return JSON.stringify(parsed);
}

function noteAssistant(reasoning: string, toolIds: string[], content: string): void {
  if (!reasoning) return;
  if (toolIds.length) remember(`tools:${toolIds.join(",")}`, reasoning);
  remember(`text:${content}`, reasoning);
}

function collectFromJson(payload: string): void {
  let parsed: {
    choices?: Array<{
      message?: { reasoning_content?: string | null; content?: string | null; tool_calls?: WireToolCall[] };
    }>;
  };
  try {
    parsed = JSON.parse(payload) as typeof parsed;
  } catch {
    return;
  }
  const message = parsed.choices?.[0]?.message;
  if (!message?.reasoning_content) return;
  noteAssistant(
    message.reasoning_content,
    (message.tool_calls ?? []).map((call) => call.id ?? "").filter(Boolean),
    message.content ?? "",
  );
}

interface SseState {
  reasoning: string;
  content: string;
  toolIds: string[];
  buffer: string;
}

function takeSseLine(state: SseState, line: string): void {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return;
  const data = trimmed.slice(5).trim();
  if (!data || data === "[DONE]") return;
  try {
    const chunk = JSON.parse(data) as {
      choices?: Array<{
        delta?: {
          reasoning_content?: string | null;
          content?: string | null;
          tool_calls?: Array<{ id?: string }>;
        };
      }>;
    };
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.reasoning_content) state.reasoning += delta.reasoning_content;
    if (delta?.content) state.content += delta.content;
    for (const call of delta?.tool_calls ?? []) {
      if (call.id && !state.toolIds.includes(call.id)) state.toolIds.push(call.id);
    }
  } catch {
    // A partial SSE line is ignored until the rest of the chunk arrives.
  }
}

function cleanHeaders(source: Response["headers"]): Record<string, string> {
  const headers: Record<string, string> = {};
  source.forEach((value, name) => {
    headers[name] = value;
  });
  return headers;
}

function streamAndRemember(response: Response): Response {
  const body = response.body;
  if (!body) return response;
  const decoder = new TextDecoder();
  const state: SseState = { reasoning: "", content: "", toolIds: [], buffer: "" };
  const stream = body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        controller.enqueue(bytes);
        state.buffer += decoder.decode(bytes, { stream: true });
        const lines = state.buffer.split("\n");
        state.buffer = lines.pop() ?? "";
        for (const line of lines) takeSseLine(state, line);
      },
      flush() {
        state.buffer += decoder.decode();
        if (state.buffer) takeSseLine(state, state.buffer);
        noteAssistant(state.reasoning, state.toolIds, state.content);
      },
    }),
  );
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanHeaders(response.headers),
  });
}

async function readAndRemember(response: Response): Promise<Response> {
  const text = await response.text();
  collectFromJson(text);
  return new Response(text, {
    status: response.status,
    statusText: response.statusText,
    headers: cleanHeaders(response.headers),
  });
}

export function createColabFastFetch(reasoningEffort: string | undefined): typeof fetch {
  const wrapped = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = typeof init?.body === "string" ? prepareColabFastRequest(init.body, reasoningEffort) : init?.body;
    const response = await fetch(input, { ...init, body });
    if (!response.ok || !response.body) return response;
    const contentType = response.headers.get("content-type") ?? "";
    if (contentType.includes("text/event-stream")) return streamAndRemember(response);
    return readAndRemember(response);
  };
  return wrapped as typeof fetch;
}
