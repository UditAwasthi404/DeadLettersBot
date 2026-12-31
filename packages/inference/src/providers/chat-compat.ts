/** Shared Chat Completions session for OpenAI-compatible specialist APIs. */

import type { ModelMessage } from "@agentos/shared";
import { type ProviderSpec, resolveProviderSpec } from "../provider-spec.ts";
import type {
  InferencePurpose,
  InferenceSession,
  InferenceSessionOptions,
  InferenceStreamEvent,
  InferenceTool,
  ProviderFactory,
} from "../session.ts";
import { inferenceSessionId } from "../session.ts";
import { streamProvider } from "./complete.ts";

export class ChatCompatSession implements InferenceSession {
  readonly providerId: string;
  readonly purpose: InferencePurpose;
  readonly spec: ProviderSpec;
  private readonly options?: InferenceSessionOptions;

  get model(): string {
    return this.spec.model;
  }

  get sessionId(): string {
    return inferenceSessionId(this.providerId, this.spec.model, this.purpose);
  }

  constructor(purpose: InferencePurpose, spec: ProviderSpec, options?: InferenceSessionOptions) {
    this.providerId = spec.id;
    this.purpose = purpose;
    this.spec = spec;
    this.options = options;
  }

  streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
  ): AsyncIterable<InferenceStreamEvent> {
    return streamProvider(this.spec, messages, tools, this.options);
  }
}

/** Factory that resolves `id` through provider-spec defaults, keys, and base URLs. */
export function chatCompatProvider(id: string): ProviderFactory {
  return {
    id,
    createSession(purpose, model, options) {
      return new ChatCompatSession(
        purpose,
        resolveProviderSpec(id, process.env, {
          purpose,
          model,
          baseURL: options?.baseURL,
        }),
        options,
      );
    },
  };
}
