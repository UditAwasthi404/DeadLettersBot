/** Experimental Colab Fast provider — OpenAI-compatible SGLang on a Colab G4 tunnel. */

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

function abortError(): Error {
  const error = new Error("The Colab Fast request was cancelled.");
  error.name = "AbortError";
  return error;
}

export class ColabFastSession implements InferenceSession {
  readonly providerId = "colab-fast";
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

  async *streamComplete(
    messages: ModelMessage[],
    tools?: InferenceTool[],
    signal?: AbortSignal,
  ): AsyncIterable<InferenceStreamEvent> {
    const abortSignal = signal ?? this.options?.abortSignal;
    try {
      yield* streamProvider(this.spec, messages, tools, {
        ...this.options,
        ...(abortSignal ? { abortSignal } : {}),
      });
    } catch (err) {
      if (abortSignal?.aborted) throw abortError();
      throw err;
    }
    if (abortSignal?.aborted) throw abortError();
  }
}

export const colabFastProvider: ProviderFactory = {
  id: "colab-fast",
  createSession(purpose, model, options) {
    return new ColabFastSession(
      purpose,
      resolveProviderSpec("colab-fast", process.env, {
        purpose,
        model,
        baseURL: options?.baseURL,
      }),
      options,
    );
  },
};
