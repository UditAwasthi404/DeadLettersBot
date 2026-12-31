import { describe, expect, test } from "bun:test";
import { connectorCallParametersFor } from "@agentos/agent-core";
import { decryptConnectorSecret, listAppConnectors } from "@agentos/connectors";
import { APP_CONNECTOR_ACTIONS, accounts, connectorAccounts } from "@agentos/shared";
import { Hono } from "hono";
import { sign } from "hono/jwt";
import {
  connectorRequestServices,
  describeConnectedConnectors,
  isSubagentReadOnlyConnectorAction,
} from "./connector-availability.ts";
import { createGateway } from "./gateway.ts";

const KEY = "ab".repeat(32);

describe("catalog connectors", () => {
  test("the tool catalog matches the implemented actions", () => {
    const implemented = Object.fromEntries(
      listAppConnectors().map((app) => [app.id, app.actions.map((action) => action.name)]),
    );
    expect(implemented).toEqual(APP_CONNECTOR_ACTIONS as unknown as Record<string, string[]>);
  });

  test("only connected services are advertised, and subagents only read", () => {
    const call = { service: "github", action: "CreateIssue", params: {} };
    expect(connectorCallParametersFor([]).safeParse(call).success).toBe(false);
    expect(connectorCallParametersFor(["github"]).safeParse(call).success).toBe(true);
    expect(connectorCallParametersFor(["github"], true).safeParse(call).success).toBe(false);
    expect(isSubagentReadOnlyConnectorAction("github", "ListIssues")).toBe(true);
    expect(isSubagentReadOnlyConnectorAction("github", "CreateIssue")).toBe(false);
    expect(describeConnectedConnectors(["github"])).toContain("CreateIssue(repo, title, body?)");
  });

  test("recognizes requests a connected service can handle", () => {
    const on = ["github", "google-docs"];
    expect(connectorRequestServices("list my open issues on GitHub", on)).toEqual(["github"]);
    expect(connectorRequestServices("create a google doc about cats", on)).toEqual(["google-docs"]);
    expect(connectorRequestServices("open GitHub in chrome", on)).toEqual([]);
    expect(connectorRequestServices("check my notion pages", on)).toEqual([]);
  });

  test("stores a verified token encrypted and never returns it", async () => {
    const saved = { ...process.env };
    const originalFetch = globalThis.fetch;
    process.env.JWT_SECRET = "connector-test-secret";
    process.env.CONNECTOR_ENCRYPTION_KEY = KEY;
    const accountId = crypto.randomUUID();
    const rows: Array<Record<string, unknown>> = [];
    const db = {
      select: () => ({
        from: (table: unknown) => {
          const load = () => (table === accounts ? [{ id: accountId, sessionVersion: 0 }] : []);
          const chain = Object.assign(Promise.resolve().then(load), {
            where: () => chain,
            limit: (n: number) => Promise.resolve(load().slice(0, n)),
          });
          return chain;
        },
      }),
      insert: (table: unknown) => ({
        values: (row: Record<string, unknown>) =>
          Object.assign(Promise.resolve(), {
            onConflictDoUpdate: () => ({
              returning: async () => {
                if (table === connectorAccounts) rows.push(row);
                return [
                  { service: row.service, scopes: [], expiresAt: null, connectedAt: new Date() },
                ];
              },
            }),
          }),
      }),
      execute: async () => [],
    };
    const app = new Hono();
    createGateway(app, {
      db: db as never,
      redis: { incr: async () => 1, expire: async () => 1 } as never,
      blob: {} as never,
      providers: [],
      vm: {} as never,
      accountVms: new Map(),
    });
    const jwt = await sign({ accountId, sessionVersion: 0 }, "connector-test-secret");
    const post = (service: string) =>
      app.request(`http://127.0.0.1:8787/v1/connectors/token/${service}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
        body: JSON.stringify({ credentials: { token: "ghp_supersecret" } }),
      });
    try {
      globalThis.fetch = (async () =>
        new Response("{}", { status: 401 })) as unknown as typeof fetch;
      expect((await post("github")).status).toBe(400);
      expect((await post("gmail")).status).toBe(400);
      expect(rows).toHaveLength(0);

      globalThis.fetch = (async () => Response.json({ login: "octo" })) as unknown as typeof fetch;
      const ok = await post("github");
      expect(ok.status).toBe(201);
      const text = await ok.text();
      expect(text).toContain("octo");
      expect(text).not.toContain("ghp_supersecret");
      const cipher = String(rows[0]?.accessTokenCiphertext);
      expect(cipher).not.toContain("ghp_supersecret");
      expect(await decryptConnectorSecret(cipher, KEY)).toContain("ghp_supersecret");
    } finally {
      globalThis.fetch = originalFetch;
      for (const name of ["JWT_SECRET", "CONNECTOR_ENCRYPTION_KEY"]) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
      }
    }
  });
});
