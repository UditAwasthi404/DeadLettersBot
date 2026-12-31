/** NVIDIA NIM provider — OpenAI-compatible Chat Completions at integrate.api.nvidia.com. */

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

export class NvidiaSession implements InferenceSession {
  readonly providerId = "nvidia";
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
    signal?: AbortSignal,
  ): AsyncIterable<InferenceStreamEvent> {
    return streamProvider(this.spec, messages, tools, {
      ...this.options,
      ...(signal ? { abortSignal: signal } : {}),
    });
  }
}

export const nvidiaProvider: ProviderFactory = {
  id: "nvidia",
  createSession(purpose, model, options) {
    return new NvidiaSession(
      purpose,
      resolveProviderSpec("nvidia", process.env, {
        purpose,
        model,
        baseURL: options?.baseURL,
      }),
      options,
    );
  },
};
