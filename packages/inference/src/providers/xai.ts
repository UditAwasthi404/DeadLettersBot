/** xAI provider — OpenAI-compatible Chat Completions at api.x.ai. */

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
import { streamProvider } from "./complete.ts";

export class XaiSession implements InferenceSession {
  readonly providerId = "xai";
  readonly purpose: InferencePurpose;
  readonly spec: ProviderSpec;
  private readonly options?: InferenceSessionOptions;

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

export const xaiProvider: ProviderFactory = {
  id: "xai",
  createSession(purpose, model, options) {
    return new XaiSession(
      purpose,
      resolveProviderSpec("xai", process.env, {
        purpose,
        model,
        baseURL: options?.baseURL,
      }),
      options,
    );
  },
};
