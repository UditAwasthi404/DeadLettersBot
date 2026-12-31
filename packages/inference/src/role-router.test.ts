import { describe, expect, test } from "bun:test";
import { createRoleFallbackSession } from "./fallback.ts";
import { groqProvider } from "./providers/specialists.ts";
import { xaiProvider } from "./providers/xai.ts";
import { providersForRole, resolveRoleRoute } from "./role-router.ts";
import type { ProviderFactory } from "./session.ts";

describe("per-role provider routing", () => {
  test("keeps a single-provider install on that provider for every role", () => {
    const env = { INFERENCE_PROVIDERS: "xai", XAI_API_KEY: "x" };
    for (const role of ["intent", "summarization", "executor", "main", "verifier"] as const) {
      const route = resolveRoleRoute(role, env);
      expect(route.providerIds).toEqual(["xai"]);
      expect(route.models.xai).toBe("grok-4.3");
    }
  });

  test("prefers free-first cheap providers when several keys are present", () => {
    const env = {
      INFERENCE_PROVIDERS: "xai",
      XAI_API_KEY: "x",
      NVIDIA_API_KEY: "nv",
      GROQ_API_KEY: "gsk",
      GEMINI_API_KEY: "g",
    };
    const intent = resolveRoleRoute("intent", env);
    expect(intent.providerIds[0]).toBe("nvidia");
    expect(intent.models.nvidia).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");
    expect(intent.models.google).toBe("gemini-3.5-flash-lite");
    expect(intent.models.groq).toBe("openai/gpt-oss-20b");

    const executor = resolveRoleRoute("executor", env);
    expect(executor.providerIds.slice(0, 3)).toEqual(["nvidia", "groq", "google"]);
    expect(executor.models.nvidia).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");

    const planner = resolveRoleRoute("main", env);
    expect(planner.providerIds[0]).toBe("nvidia");
    expect(planner.models.nvidia).toBe("nvidia/nemotron-3.5-super-vl-120b-a12b");
    expect(planner.models.xai).toBe("grok-4.3");
    expect(planner.models.google).toBe("gemini-3.8-flash");
  });

  test("honors per-role and cheap/frontier env overrides", () => {
    const env = {
      INFERENCE_PROVIDERS: "xai,groq",
      XAI_API_KEY: "x",
      GROQ_API_KEY: "gsk",
      AGENTOS_INTENT_PROVIDER: "groq",
      AGENTOS_INTENT_MODEL: "openai/gpt-oss-20b",
      AGENTOS_FRONTIER_PROVIDER: "xai",
      AGENTOS_VERIFIER_PROVIDER: "xai",
    };
    expect(resolveRoleRoute("intent", env).providerIds[0]).toBe("groq");
    expect(resolveRoleRoute("intent", env).models.groq).toBe("openai/gpt-oss-20b");
    expect(resolveRoleRoute("intent", env).models.xai).toBe("grok-4.3");
    expect(resolveRoleRoute("verifier", env).providerIds[0]).toBe("xai");
    expect(resolveRoleRoute("main", env).providerIds[0]).toBe("xai");
  });

  test("assigns shared model settings only to the configured provider or role leader", () => {
    const env = {
      INFERENCE_PROVIDERS: "gemini,xai",
      INFERENCE_MODEL: "chosen-main",
      INFERENCE_EXECUTOR_MODEL: "chosen-executor",
      AGENTOS_EXECUTOR_PROVIDER: "xai",
      AGENTOS_MAIN_PROVIDER: "xai",
    };
    expect(resolveRoleRoute("main", env).models).toEqual({ google: "chosen-main", xai: "grok-4.3" });
    expect(resolveRoleRoute("executor", env).models).toEqual({
      google: "gemini-3.5-flash-lite",
      xai: "chosen-executor",
    });
    expect(resolveRoleRoute("main", env, { pinnedProviderId: "google", pinnedModel: "pinned" }).models.google).toBe("pinned");
  });

  test("strict grok-4.7 pin keeps action decisions on that pair only", () => {
    const env = {
      INFERENCE_PROVIDERS: "google,groq,xai",
      XAI_API_KEY: "x",
      GEMINI_API_KEY: "g",
      GROQ_API_KEY: "q",
      XAI_MODEL: "grok-4.3",
      AGENTOS_AUTO_ROUTE: "0",
    };
    const pin = { pinnedProviderId: "xai", pinnedModel: "grok-4.7" };
    for (const role of ["main", "executor", "planner", "verifier"] as const) {
      const route = resolveRoleRoute(role, env, pin);
      expect(route.providerIds).toEqual(["xai"]);
      expect(route.models).toEqual({ xai: "grok-4.7" });
      expect(route.exclusive).toBe(true);
      expect(route.requestedModel).toBe("grok-4.7");
    }
    const pool: ProviderFactory[] = [
      { id: "google" } as ProviderFactory,
      { id: "groq" } as ProviderFactory,
      { id: "xai" } as ProviderFactory,
    ];
    expect(providersForRole(pool, resolveRoleRoute("executor", env, pin)).map((provider) => provider.id)).toEqual([
      "xai",
    ]);
    expect(resolveRoleRoute("executor", env).providerIds[0]).toBe("groq");
    expect(resolveRoleRoute("intent", env, pin).providerIds[0]).toBe("google");
    expect(resolveRoleRoute("intent", env, pin).models.google).toBe("gemini-3.5-flash-lite");
  });

  test("orders factories to match the role route", () => {
    const pool: ProviderFactory[] = [xaiProvider, groqProvider];
    const route = resolveRoleRoute(
      "intent",
      { XAI_API_KEY: "x", GROQ_API_KEY: "gsk", INFERENCE_PROVIDERS: "xai,groq" },
      undefined,
      pool,
    );
    expect(providersForRole(pool, route).map((provider) => provider.id)[0]).toBe("groq");
  });

  test("createRoleFallbackSession stays on the only ready provider", () => {
    const previous = {
      providers: process.env.INFERENCE_PROVIDERS,
      xai: process.env.XAI_API_KEY,
      groq: process.env.GROQ_API_KEY,
      auto: process.env.AGENTOS_AUTO_ROUTE,
    };
    process.env.INFERENCE_PROVIDERS = "xai";
    process.env.XAI_API_KEY = "x";
    restore("GROQ_API_KEY", undefined);
    process.env.AGENTOS_AUTO_ROUTE = "0";
    try {
      const session = createRoleFallbackSession("intent", [xaiProvider]);
      expect(session.providerId).toBe("xai");
      expect(session.purpose).toBe("summarization");
    } finally {
      restore("INFERENCE_PROVIDERS", previous.providers);
      restore("XAI_API_KEY", previous.xai);
      restore("GROQ_API_KEY", previous.groq);
      restore("AGENTOS_AUTO_ROUTE", previous.auto);
    }
  });
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) process.env[name] = undefined;
  else process.env[name] = value;
}
