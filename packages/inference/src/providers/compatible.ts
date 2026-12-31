/** Any OpenAI-compatible endpoint: Ollama, LM Studio, vLLM, or a proxy. */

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

export class CompatibleSession implements InferenceSession {
  readonly providerId = "openai-compatible";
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

function create(purpose: InferencePurpose, model?: string, options?: InferenceSessionOptions) {
  return new CompatibleSession(
    purpose,
    resolveProviderSpec("openai-compatible", process.env, {
      purpose,
      model,
      baseURL: options?.baseURL,
    }),
    options,
  );
}

export const compatibleProvider: ProviderFactory = {
  id: "openai-compatible",
  createSession: create,
};

export const compatibleAliasProvider: ProviderFactory = {
  id: "compatible",
  createSession: create,
};

export const customProvider: ProviderFactory = {
  id: "custom",
  createSession: create,
};
