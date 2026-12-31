/** Ollama via its OpenAI-compatible /v1 endpoint, so tool schemas are sent intact. */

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

export class OllamaSession implements InferenceSession {
  readonly providerId = "ollama";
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

export const ollamaProvider: ProviderFactory = {
  id: "ollama",
  createSession(purpose, model, options) {
    return new OllamaSession(
      purpose,
      resolveProviderSpec("ollama", process.env, {
        purpose,
        model,
        baseURL: options?.baseURL,
      }),
      options,
    );
  },
};
