/**
 * Gemini 3 requires a thought_signature on earlier tool calls. The OpenAI SDK drops that
 * field, so this fetch wrapper remembers signatures from responses and puts them back on
 * later requests. Tool calls from other models get Google's skip placeholder.
 */

export const SKIP_THOUGHT_SIGNATURE = "skip_thought_signature_validator";
const MAX_SIGNATURES = 2_000;

const signatures = new Map<string, string>();

interface WireToolCall {
  id?: string;
  index?: number;
  extra_content?: { google?: { thought_signature?: string } };
}

function key(model: string, id: string): string {
  return `${model}:${id}`;
}

export function rememberThoughtSignature(model: string, id: string, signature: string): void {
  const k = key(model, id);
  signatures.delete(k);
  signatures.set(k, signature);
  if (signatures.size > MAX_SIGNATURES) {
    const oldest = signatures.keys().next().value;
    if (oldest !== undefined) signatures.delete(oldest);
  }
}

export function resetThoughtSignatures(): void {
  signatures.clear();
}

export function attachThoughtSignatures(body: string, model: string): string {
  let parsed: { messages?: Array<{ role?: string; tool_calls?: WireToolCall[] }> };
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  let changed = false;
  for (const message of parsed.messages ?? []) {
    if (message.role !== "assistant" || !Array.isArray(message.tool_calls)) continue;
    message.tool_calls.forEach((call, index) => {
      if (call.extra_content?.google?.thought_signature) return;
      const stored = call.id ? signatures.get(key(model, call.id)) : undefined;
      // Parallel calls only need a signature on the first one.
      const signature = stored ?? (index === 0 ? SKIP_THOUGHT_SIGNATURE : undefined);
      if (!signature) return;
      call.extra_content = {
        ...call.extra_content,
        google: { ...call.extra_content?.google, thought_signature: signature },
      };
      changed = true;
    });
  }
  return changed ? JSON.stringify(parsed) : body;
}

interface StreamState {
  ids: Map<number, string>;
  slots: Map<string, number>;
  last: number;
}

function newState(): StreamState {
  return { ids: new Map(), slots: new Map(), last: 0 };
}

/** Records signatures and fills in the tool-call index Gemini omits. */
function normalizeChunk(raw: string, model: string, state: StreamState): string {
  if (!raw.includes("tool_calls")) return raw;
  let chunk: {
    choices?: Array<{
      delta?: { tool_calls?: WireToolCall[] };
      message?: { tool_calls?: WireToolCall[] };
    }>;
  };
  try {
    chunk = JSON.parse(raw);
  } catch {
    return raw;
  }
  let changed = false;
  for (const choice of chunk.choices ?? []) {
    const streamed = Array.isArray(choice.delta?.tool_calls);
    const calls = choice.delta?.tool_calls ?? choice.message?.tool_calls ?? [];
    calls.forEach((call, position) => {
      let slot = call.index ?? position;
      if (streamed && call.index === undefined) {
        if (call.id) {
          slot = state.slots.get(call.id) ?? state.slots.size;
          state.slots.set(call.id, slot);
        } else {
          slot = state.last;
        }
        call.index = slot;
        changed = true;
      }
      state.last = slot;
      if (call.id) state.ids.set(slot, call.id);
      const id = call.id ?? state.ids.get(slot);
      const signature = call.extra_content?.google?.thought_signature;
      if (id && signature) rememberThoughtSignature(model, id, signature);
    });
  }
  return changed ? JSON.stringify(chunk) : raw;
}

export function createGeminiSignatureFetch(
  model: string,
  base: typeof fetch = fetch,
): typeof fetch {
  const wrapped = async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const nextInit =
      typeof init?.body === "string"
        ? { ...init, body: attachThoughtSignatures(init.body, model) }
        : init;
    const response = await base(input, nextInit);
    if (!response.ok || !response.body) return response;
    const type = response.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const text = await response.text();
      return new Response(normalizeChunk(text, model, newState()), {
        status: response.status,
        statusText: response.statusText,
        headers: cleanHeaders(response.headers),
      });
    }
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const state = newState();
    let buffer = "";
    const line = (value: string) => {
      if (!value.startsWith("data:")) return value;
      const raw = value.slice(5).trim();
      const next = normalizeChunk(raw, model, state);
      return next === raw ? value : `data: ${next}`;
    };
    const stream = response.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(bytes, controller) {
          buffer += decoder.decode(bytes, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          if (lines.length) {
            controller.enqueue(encoder.encode(lines.map((value) => `${line(value)}\n`).join("")));
          }
        },
        flush(controller) {
          const rest = buffer + decoder.decode();
          if (rest) controller.enqueue(encoder.encode(line(rest)));
        },
      }),
    );
    return new Response(stream, {
      status: response.status,
      statusText: response.statusText,
      headers: cleanHeaders(response.headers),
    });
  };
  return wrapped as typeof fetch;
}

function cleanHeaders(source: Response["headers"]): Record<string, string> {
  const headers: Record<string, string> = {};
  source.forEach((value, name) => {
    if (name !== "content-encoding" && name !== "content-length") headers[name] = value;
  });
  return headers;
}
