import { describe, expect, test } from "bun:test";
import { callAppConnector, listAppConnectors, verifyConnectorCredentials } from "./apps.ts";
import { isGoogleConnector, oauthConfigFor, revokeConnectorToken } from "./index.ts";

type Seen = { url: string; method: string; headers: Record<string, string>; body: unknown };

function fake(reply: unknown = {}, status = 200) {
  const seen: Seen[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(typeof reply === "string" ? reply : JSON.stringify(reply), { status });
  }) as typeof fetch;
  return { seen, impl };
}

const creds = {
  token: "123456:secretvalue",
  apiKey: "apikeyvalue",
  site: "team.atlassian.net",
  email: "me@example.com",
};

describe("catalog connectors", () => {
  test("every action reaches a fixed HTTPS host", async () => {
    const args: Record<string, unknown> = new Proxy(
      {
        repo: "octo/hello",
        values: [["a"]],
        fields: { a: 1 },
        status: "resolved",
        objectType: "contacts",
        filter: undefined,
        completed: true,
      },
      { get: (target, key) => (key in target ? target[key as keyof typeof target] : "123") },
    );
    for (const app of listAppConnectors()) {
      const secret =
        app.auth === "oauth"
          ? "oauth-token"
          : JSON.stringify(app.id === "trello" ? { ...creds, token: "tok" } : creds);
      for (const action of app.actions) {
        expect(action.name).toMatch(/^(List|Read|Get|Query|Create|Update|Write|Post)/);
        const { seen, impl } = fake({ id: "123", documentId: "123", ok: true });
        await callAppConnector(app.id, action.name, args, secret, impl);
        expect(seen.length).toBeGreaterThan(0);
        for (const call of seen) expect(new URL(call.url).protocol).toBe("https:");
      }
    }
  });

  test("verifies credentials and names the account", async () => {
    const { seen, impl } = fake({ login: "octo" });
    const result = await verifyConnectorCredentials("github", { token: " ghp_abcdef " }, impl);
    expect(result.account).toBe("octo");
    expect(JSON.parse(result.secret)).toEqual({ token: "ghp_abcdef" });
    expect(seen[0]?.headers.Authorization).toBe("Bearer ghp_abcdef");
  });

  test("rejects bad credentials without echoing them", async () => {
    await expect(
      verifyConnectorCredentials("github", { token: "ghp_abcdef" }, fake("no", 401).impl),
    ).rejects.toThrow("GitHub rejected these credentials");
    await expect(
      verifyConnectorCredentials(
        "slack",
        { token: "xoxb-abcdef" },
        fake({ ok: false, error: "invalid_auth" }).impl,
      ),
    ).rejects.toThrow("invalid_auth");
    const leaky = (async (input: string) => {
      throw new Error(`failed ${input}`);
    }) as unknown as typeof fetch;
    const error = await verifyConnectorCredentials("telegram", creds, leaky).catch((e) => e);
    expect(String(error)).not.toContain("secretvalue");
    const echoed = await callAppConnector(
      "github",
      "ListRepos",
      {},
      JSON.stringify({ token: "ghp_abcdef" }),
      fake("bad ghp_abcdef", 500).impl,
    ).catch((e) => e);
    expect(String(echoed)).not.toContain("ghp_abcdef");
  });

  test("keeps requests on the provider's host and path", async () => {
    const { seen, impl } = fake({});
    await expect(
      verifyConnectorCredentials("jira", { ...creds, site: "evil.example.com" }, impl),
    ).rejects.toThrow("Atlassian");
    await expect(
      callAppConnector(
        "todoist",
        "UpdateTask",
        { taskId: "..", completed: true },
        JSON.stringify(creds),
        impl,
      ),
    ).rejects.toThrow("invalid");
    await expect(
      callAppConnector(
        "github",
        "ReadFile",
        { repo: "a/b", path: "../../user" },
        JSON.stringify(creds),
        impl,
      ),
    ).rejects.toThrow("invalid");
    expect(seen).toHaveLength(0);
  });

  test("does not follow a redirect to another origin", async () => {
    const urls: string[] = [];
    const impl = (async (input: string) => {
      urls.push(input);
      return new Response("", { status: 302, headers: { location: "https://evil.example/x" } });
    }) as unknown as typeof fetch;
    await expect(
      callAppConnector("figma", "ReadFile", { fileKey: "abc" }, JSON.stringify(creds), impl),
    ).rejects.toThrow("302");
    expect(urls).toHaveLength(1);
  });

  test("shapes provider payloads", async () => {
    const doc = await callAppConnector(
      "google-docs",
      "ReadDocument",
      { documentId: "https://docs.google.com/document/d/abc123/edit" },
      "t",
      fake({
        documentId: "abc123",
        title: "Plan",
        body: { content: [{ paragraph: { elements: [{ textRun: { content: "Hello\n" } }] } }] },
      }).impl,
    );
    expect(doc).toEqual({ documentId: "abc123", title: "Plan", text: "Hello\n" });

    const discord = fake({ id: "1" });
    await callAppConnector(
      "discord",
      "PostMessage",
      { channelId: "42", body: "hi" },
      JSON.stringify(creds),
      discord.impl,
    );
    expect(discord.seen[0]?.url).toBe("https://discord.com/api/v10/channels/42/messages");
    expect(discord.seen[0]?.headers.Authorization).toBe(`Bot ${creds.token}`);

    const many = Array.from({ length: 50 }, () => ({ full_name: "x".repeat(500) }));
    const cut = (await callAppConnector(
      "github",
      "ListRepos",
      {},
      JSON.stringify(creds),
      fake(many).impl,
    )) as {
      truncated: boolean;
      items: unknown[];
    };
    expect(cut.truncated).toBe(true);
    expect(cut.items.length).toBeGreaterThan(5);
  });

  test("Google extras use OAuth and pasted tokens are never sent to Google", async () => {
    for (const app of listAppConnectors()) {
      expect(isGoogleConnector(app.id)).toBe(app.auth === "oauth");
      if (app.auth === "oauth")
        expect(oauthConfigFor(app.id, { googleClientId: "id" }).scopes.length).toBeGreaterThan(0);
    }
    const { seen, impl } = fake({});
    expect(await revokeConnectorToken("github", "secret", null, impl)).toBe(false);
    expect(seen).toHaveLength(0);
  });
});
