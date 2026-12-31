import { describe, expect, test } from "bun:test";
import { createLiveGuideSession } from "./live-guide.ts";

describe("live guide session", () => {
  test("only explicitly enabled Control declares the desktop tool and preserves quota timing", async () => {
    const env = { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "test" };
    const disabled = await createLiveGuideSession(
      env,
      async () => {
        throw new Error("must not create");
      },
      true,
    );
    expect(disabled.status).toBe(403);
    const quota = await createLiveGuideSession(
      { ...env, AGENTOS_GEMINI_LIVE_CONTROL: "1" },
      async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        expect(body.tools.map((tool: { name: string }) => tool.name)).toEqual(["desktop_action"]);
        return new Response("{}", { status: 429, headers: { "retry-after": "3600" } });
      },
      true,
    );
    expect(quota.status).toBe(429);
    expect(quota.body.error).toContain("60 min");
  });
  test("stays off unless the flag is exactly 1", async () => {
    const result = await createLiveGuideSession({}, async () => {
      throw new Error("should not fetch");
    });
    expect(result.status).toBe(404);
    expect(result.body.interactionId).toBeNull();
  });

  test("creates a guide session without returning the API key", async () => {
    const result = await createLiveGuideSession(
      { AGENTOS_GEMINI_LIVE: "1", GEMINI_API_KEY: "secret-live-key" },
      async (_url, init) => {
        expect(JSON.stringify(init)).toContain("secret-live-key");
        return new Response(JSON.stringify({ id: "interactions/demo", model: "gemini-live-1" }), {
          status: 200,
        });
      },
    );
    expect(result.status).toBe(200);
    expect(result.body).toEqual({
      ok: true,
      model: "gemini-live-1",
      interactionId: "interactions/demo",
    });
    expect(JSON.stringify(result.body)).not.toContain("secret-live-key");
  });
});
