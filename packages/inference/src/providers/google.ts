/** Google Gemini through the OpenAI-compatible Gemini endpoint. */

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

export class GoogleSession implements InferenceSession {
  readonly providerId = "google";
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

export const googleProvider: ProviderFactory = {
  id: "google",
  createSession(purpose, model, options) {
    return new GoogleSession(
      purpose,
      resolveProviderSpec("google", process.env, {
        purpose,
        model,
        baseURL: options?.baseURL,
      }),
      options,
    );
  },
};

/** Alias so a bot can store provider id "gemini". */
export const geminiProvider: ProviderFactory = {
  id: "gemini",
  createSession(purpose, model, options) {
    return googleProvider.createSession(purpose, model, options);
  },
};
