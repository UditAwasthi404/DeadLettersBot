/**
 * Authenticated placement, device pairing, handoff and remote job routes.
 * Secrets, media and approvals are never returned.
 */
import type { Database } from "@agentos/shared";
import { cloudJobsTable, handoffTransfers, placementDevices, taskCheckpoints, taskLeases } from "@agentos/shared";
import type { Hono } from "hono";
import { cloudJobs } from "./cloud-jobs.ts";
import { HandoffEngine, MemoryHandoffStore, type HandoffDestination } from "./handoff.ts";
import { localExecutorRegistry } from "./local-executor-registry.ts";
import { resolvePlacement, type PlacementAvailability } from "./placement.ts";
import { parsePlacementRequest } from "@agentos/shared";

const handoff = new HandoffEngine(new MemoryHandoffStore());

export function placementAvailability(env: Record<string, string | undefined> = process.env): PlacementAvailability {
  const cloud = env.AGENTOS_DEPLOYMENT === "cloud" || env.AGENTOS_CLOUD_VM === "1";
  return {
    deployment: cloud ? "cloud" : "local",
    localVmReady: env.AGENTOS_LOCAL_VM_READY !== "0",
    cloudVmReady: cloud,
    hostReady: true,
    cloudConfigured: cloud,
  };
}

export function registerPlacementRoutes(
  app: Hono,
  db: Database,
  authenticateRequest: (
    header: string | undefined,
    db: Database,
  ) => Promise<{ accountId: string }>,
): void {
  app.get("/v1/placement", async (c) => {
    await authenticateRequest(c.req.header("Authorization"), db);
    const availability = placementAvailability();
    return c.json({
      ok: true,
      availability,
      choices: ["chat", "local_vm", "cloud_vm", "on_my_pc", "auto"].map((placement) =>
        resolvePlacement(parsePlacementRequest({ version: 1, placement }), availability),
      ),
    });
  });

  app.post("/v1/devices/pair/offer", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    return c.json({ ok: true, ...localExecutorRegistry.offer(auth.accountId) });
  });

  app.post("/v1/devices/pair", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as {
      code?: unknown;
      label?: unknown;
      capabilities?: unknown;
      capacity?: unknown;
    } | null;
    try {
      const paired = localExecutorRegistry.pair({
        code: typeof body?.code === "string" ? body.code : "",
        accountId: auth.accountId,
        label: typeof body?.label === "string" ? body.label : "Local PC",
        capabilities: Array.isArray(body?.capabilities)
          ? body.capabilities.filter((item): item is string => typeof item === "string")
          : ["local_vm", "on_my_pc"],
        capacity: typeof body?.capacity === "number" ? body.capacity : 1,
      });
      await db
        .insert(placementDevices)
        .values({
          id: paired.deviceId,
          accountId: auth.accountId,
          label: typeof body?.label === "string" ? body.label : "Local PC",
          tokenHash: "stored-separately",
          capabilities: ["local_vm", "on_my_pc"],
        })
        .catch(() => undefined);
      return c.json({ ok: true, deviceId: paired.deviceId, token: paired.token });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : "pair failed" }, 400);
    }
  });

  app.post("/v1/devices/heartbeat", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as { deviceId?: unknown; token?: unknown } | null;
    try {
      const device = localExecutorRegistry.heartbeat(
        typeof body?.deviceId === "string" ? body.deviceId : "",
        typeof body?.token === "string" ? body.token : "",
        auth.accountId,
      );
      return c.json({ ok: true, deviceId: device.deviceId, revoked: device.revoked });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : "heartbeat failed" }, 403);
    }
  });

  app.post("/v1/devices/revoke", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as { deviceId?: unknown } | null;
    try {
      localExecutorRegistry.revoke(typeof body?.deviceId === "string" ? body.deviceId : "", auth.accountId);
      return c.json({ ok: true });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : "revoke failed" }, 404);
    }
  });

  app.get("/v1/devices", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    return c.json({ ok: true, devices: localExecutorRegistry.list(auth.accountId) });
  });

  app.post("/v1/handoff/start", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as {
      taskId?: unknown;
      destination?: unknown;
      work?: unknown;
      budget?: unknown;
    } | null;
    const destination = body?.destination === "cloud_vm" ? "cloud_vm" : "local_vm";
    const work = Array.isArray(body?.work) ? body.work.filter((item): item is string => typeof item === "string") : [];
    const task = handoff.start({
      taskId: typeof body?.taskId === "string" ? body.taskId : crypto.randomUUID(),
      accountId: auth.accountId,
      destination,
      work,
      budget: typeof body?.budget === "number" ? body.budget : work.length,
      workerId: "gateway",
    });
    await persistLease(db, task.taskId, auth.accountId, task.lease.owner, task.lease.epoch, task.lease.workerId);
    return c.json({ ok: true, taskId: task.taskId, epoch: task.lease.epoch, remainingBudget: task.remainingBudget });
  });

  app.post("/v1/handoff/continue", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as {
      taskId?: unknown;
      destination?: unknown;
      unitId?: unknown;
      workerId?: unknown;
      epoch?: unknown;
    } | null;
    const taskId = typeof body?.taskId === "string" ? body.taskId : "";
    const destination: HandoffDestination = body?.destination === "local_vm" ? "local_vm" : "cloud_vm";
    try {
      const current = handoff.snapshot(taskId);
      if (current.accountId !== auth.accountId) return c.json({ ok: false, error: "task not found" }, 404);
      if (typeof body?.unitId === "string") {
        handoff.verifyUnit(taskId, body.unitId, String(body.workerId ?? "gateway"), Number(body.epoch ?? current.lease.epoch));
      }
      const preview = handoff.preflight(taskId, destination);
      const workerId = String(body?.workerId ?? current.lease.workerId ?? "gateway");
      handoff.quiesce(taskId, workerId, current.lease.epoch);
      const checkpoint = handoff.checkpoint(taskId, workerId, current.lease.epoch);
      const committed = handoff.commit(taskId, destination, workerId, current.lease.epoch);
      const restored = handoff.restore(taskId, destination, `${destination}-worker`, checkpoint);
      await persistCheckpoint(db, auth.accountId, checkpoint);
      await persistTransfer(db, auth.accountId, restored);
      return c.json({
        ok: true,
        preview,
        taskId,
        epoch: restored.lease.epoch,
        remainingBudget: restored.remainingBudget,
        safeToShutdown: restored.safeToShutdown,
        nextUnit: restored.remainingWork[0] ?? null,
      });
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : "handoff failed" }, 409);
    }
  });

  app.get("/v1/handoff/:taskId", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    try {
      const task = handoff.snapshot(c.req.param("taskId"));
      if (task.accountId !== auth.accountId) return c.json({ ok: false, error: "task not found" }, 404);
      return c.json({
        ok: true,
        taskId: task.taskId,
        phase: task.phase,
        epoch: task.lease.epoch,
        remainingBudget: task.remainingBudget,
        verified: task.verifiedIds.length,
        remaining: task.remainingWork.length,
        safeToShutdown: task.safeToShutdown,
      });
    } catch {
      return c.json({ ok: false, error: "task not found" }, 404);
    }
  });

  app.post("/v1/jobs", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    const body = (await c.req.json().catch(() => null)) as { prompt?: unknown; budget?: unknown } | null;
    const taskId = crypto.randomUUID();
    const job = cloudJobs.submit({
      taskId,
      accountId: auth.accountId,
      prompt: typeof body?.prompt === "string" ? body.prompt : "",
      budget: typeof body?.budget === "number" ? body.budget : 8,
    });
    await db
      .insert(cloudJobsTable)
      .values({
        taskId,
        accountId: auth.accountId,
        prompt: job.prompt,
        state: job.state,
        remainingBudget: job.remainingBudget,
      })
      .catch(() => undefined);
    return c.json({ ok: true, taskId, state: job.state }, 202);
  });

  app.post("/v1/jobs/:taskId/detach", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    try {
      return c.json({ ok: true, job: cloudJobs.detach(c.req.param("taskId"), auth.accountId) });
    } catch {
      return c.json({ ok: false, error: "job not found" }, 404);
    }
  });

  app.post("/v1/jobs/:taskId/tick", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    try {
      return c.json({ ok: true, job: cloudJobs.tick(c.req.param("taskId"), auth.accountId) });
    } catch {
      return c.json({ ok: false, error: "job not found" }, 404);
    }
  });

  app.post("/v1/jobs/:taskId/cancel", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    try {
      return c.json({ ok: true, job: cloudJobs.cancel(c.req.param("taskId"), auth.accountId) });
    } catch {
      return c.json({ ok: false, error: "job not found" }, 404);
    }
  });

  app.get("/v1/jobs/:taskId", async (c) => {
    const auth = await authenticateRequest(c.req.header("Authorization"), db);
    try {
      return c.json({ ok: true, job: cloudJobs.get(c.req.param("taskId"), auth.accountId) });
    } catch {
      return c.json({ ok: false, error: "job not found" }, 404);
    }
  });
}

async function persistLease(
  db: Database,
  taskId: string,
  accountId: string,
  owner: string,
  epoch: number,
  workerId: string,
): Promise<void> {
  await db
    .insert(taskLeases)
    .values({
      taskId,
      accountId,
      owner,
      epoch,
      workerId,
      expiresAt: new Date(Date.now() + 30_000),
    })
    .catch(() => undefined);
}

async function persistCheckpoint(
  db: Database,
  accountId: string,
  checkpoint: { taskId: string; revision: number; checksum: string },
): Promise<void> {
  await db
    .insert(taskCheckpoints)
    .values({
      taskId: checkpoint.taskId,
      accountId,
      revision: checkpoint.revision,
      checksum: checkpoint.checksum,
      payload: checkpoint as unknown as Record<string, unknown>,
    })
    .catch(() => undefined);
}

async function persistTransfer(
  db: Database,
  accountId: string,
  task: { taskId: string; transferId: string | null; destination: string; phase: string; safeToShutdown: boolean },
): Promise<void> {
  if (!task.transferId) return;
  await db
    .insert(handoffTransfers)
    .values({
      id: task.transferId,
      taskId: task.taskId,
      accountId,
      source: task.destination === "cloud_vm" ? "local_vm" : "cloud_vm",
      destination: task.destination,
      phase: task.phase,
      safeToShutdown: task.safeToShutdown,
    })
    .catch(() => undefined);
}

export { handoff as placementHandoffEngine };
