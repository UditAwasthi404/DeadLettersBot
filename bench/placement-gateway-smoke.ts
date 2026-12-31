#!/usr/bin/env bun
/** Local gateway placement and cloud-job smoke. Never prints credentials. */
import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { writeFileSync } from "node:fs";

const OUT = "bench/results/placement-gateway-smoke.json";

function env(name: string): string {
  return (spawnSync("docker", ["exec", "deadlettersbot-box-host-1", "printenv", name], { encoding: "utf8" }).stdout || "").trim();
}

function account(): { id: string; sessionVersion: number } {
  const raw = (
    spawnSync(
      "docker",
      ["exec", "deadlettersbot-postgres-1", "psql", "-U", "agentos", "-d", "agentos", "-tAc", "select id || ',' || session_version from accounts order by created_at asc limit 1"],
      { encoding: "utf8" },
    ).stdout || ""
  ).trim();
  const [id, version] = raw.split(",");
  return { id: id ?? "", sessionVersion: Number(version ?? 0) };
}

function token(): string {
  const secret = env("JWT_SECRET");
  const row = account();
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(
    JSON.stringify({
      accountId: row.id,
      scopes: ["admin"],
      sessionVersion: row.sessionVersion,
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(`${header}.${body}`).digest("base64url");
  return `${header}.${body}.${sig}`;
}

async function api(path: string, method: string, body?: unknown) {
  const response = await fetch(`http://127.0.0.1:8787${path}`, {
    method,
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, json: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

const started = Date.now();
const placement = await api("/v1/placement", "GET");
const job = await api("/v1/jobs", "POST", { prompt: "synthetic cloud job", budget: 8 });
const taskId = typeof job.json.taskId === "string" ? job.json.taskId : "";
await api(`/v1/jobs/${taskId}/detach`, "POST", {});
let state = "queued";
for (let i = 0; i < 8; i += 1) {
  const tick = await api(`/v1/jobs/${taskId}/tick`, "POST", {});
  const row = tick.json.job as { state?: string; result?: string; clientAttached?: boolean } | undefined;
  state = row?.state ?? state;
  if (state === "completed") break;
}
const done = await api(`/v1/jobs/${taskId}`, "GET");
const report = {
  recordedAt: new Date().toISOString(),
  placementStatus: placement.status,
  cloudVmAvailable: Array.isArray(placement.json.choices)
    ? (placement.json.choices as Array<{ requested?: string; available?: boolean }>).find((item) => item.requested === "cloud_vm")
        ?.available ?? null
    : null,
  jobCompletedAfterDetach: (done.json.job as { state?: string; clientAttached?: boolean } | undefined)?.state === "completed",
  clientAttached: (done.json.job as { clientAttached?: boolean } | undefined)?.clientAttached ?? null,
  ms: Date.now() - started,
  azureDeployed: false,
};
writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ...report, out: OUT }));
