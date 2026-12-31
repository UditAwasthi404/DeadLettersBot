/**
 * Bidirectional task handoff with fenced leases and verified checkpoints.
 * Live media, approvals and raw credentials are never transferred.
 */
import { createHash, randomUUID } from "node:crypto";

export type HandoffDestination = "local_vm" | "cloud_vm";
export type HandoffPhase =
  | "running"
  | "preflight"
  | "quiescing"
  | "checkpointed"
  | "committed"
  | "restored"
  | "safe_to_shutdown"
  | "paused"
  | "cancelled"
  | "failed";

export interface EffectRecord {
  id: string;
  kind: string;
  status: "pending" | "verified" | "uncertain";
}

export interface TaskCheckpoint {
  schemaVersion: 1;
  accountId: string;
  taskId: string;
  source: HandoffDestination;
  revision: number;
  remainingWork: string[];
  verifiedIds: string[];
  artifacts: Array<{ name: string; sha256: string }>;
  effectIds: string[];
  remainingBudget: number;
  checksum: string;
}

export interface Lease {
  owner: HandoffDestination;
  epoch: number;
  expiresAt: number;
  workerId: string;
}

export interface HandoffTask {
  taskId: string;
  accountId: string;
  destination: HandoffDestination;
  phase: HandoffPhase;
  revision: number;
  remainingBudget: number;
  verifiedIds: string[];
  remainingWork: string[];
  effects: EffectRecord[];
  lease: Lease;
  checkpoint: TaskCheckpoint | null;
  transferId: string | null;
  safeToShutdown: boolean;
  cancelled: boolean;
  needsSignIn: boolean;
}

export interface HandoffStore {
  get(taskId: string): HandoffTask | undefined;
  put(task: HandoffTask): void;
}

export class MemoryHandoffStore implements HandoffStore {
  private readonly tasks = new Map<string, HandoffTask>();
  get(taskId: string): HandoffTask | undefined {
    const task = this.tasks.get(taskId);
    return task ? structuredClone(task) : undefined;
  }
  put(task: HandoffTask): void {
    this.tasks.set(task.taskId, structuredClone(task));
  }
}

const FORBIDDEN = /(?:api[_-]?key|bearer |password|secret|cookie|authorization)/i;

export function checkpointChecksum(checkpoint: Omit<TaskCheckpoint, "checksum">): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        schemaVersion: checkpoint.schemaVersion,
        accountId: checkpoint.accountId,
        taskId: checkpoint.taskId,
        source: checkpoint.source,
        revision: checkpoint.revision,
        remainingWork: checkpoint.remainingWork,
        verifiedIds: checkpoint.verifiedIds,
        artifacts: checkpoint.artifacts,
        effectIds: checkpoint.effectIds,
        remainingBudget: checkpoint.remainingBudget,
      }),
    )
    .digest("hex");
}

export function assertTransferSafe(payload: unknown): void {
  const text = JSON.stringify(payload);
  if (FORBIDDEN.test(text)) throw new Error("handoff refused a secret, credential or media payload");
}

export class HandoffEngine {
  constructor(
    private readonly store: HandoffStore,
    private readonly now: () => number = Date.now,
    private readonly leaseMs = 30_000,
  ) {}

  start(input: {
    taskId: string;
    accountId: string;
    destination: HandoffDestination;
    work: string[];
    budget: number;
    workerId: string;
  }): HandoffTask {
    const task: HandoffTask = {
      taskId: input.taskId,
      accountId: input.accountId,
      destination: input.destination,
      phase: "running",
      revision: 1,
      remainingBudget: input.budget,
      verifiedIds: [],
      remainingWork: [...input.work],
      effects: [],
      lease: {
        owner: input.destination,
        epoch: 1,
        expiresAt: this.now() + this.leaseMs,
        workerId: input.workerId,
      },
      checkpoint: null,
      transferId: null,
      safeToShutdown: false,
      cancelled: false,
      needsSignIn: false,
    };
    this.store.put(task);
    return task;
  }

  verifyUnit(taskId: string, unitId: string, workerId: string, epoch: number): HandoffTask {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    if (task.cancelled) throw new Error("cancelled tasks cannot record more work");
    if (task.verifiedIds.includes(unitId)) return task;
    if (!task.remainingWork.includes(unitId)) throw new Error("unknown work unit");
    task.verifiedIds.push(unitId);
    task.remainingWork = task.remainingWork.filter((id) => id !== unitId);
    task.remainingBudget = Math.max(0, task.remainingBudget - 1);
    task.revision += 1;
    task.effects.push({ id: `effect-${unitId}`, kind: "write", status: "verified" });
    this.store.put(task);
    return task;
  }

  markUncertain(taskId: string, effectId: string, workerId: string, epoch: number): HandoffTask {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    const existing = task.effects.find((effect) => effect.id === effectId);
    if (existing) existing.status = "uncertain";
    else task.effects.push({ id: effectId, kind: "write", status: "uncertain" });
    task.phase = "paused";
    this.store.put(task);
    return task;
  }

  preflight(taskId: string, destination: HandoffDestination): {
    taskId: string;
    destination: HandoffDestination;
    portable: boolean;
    transferBytes: number;
    scope: string[];
    needsSignIn: boolean;
  } {
    const task = this.require(taskId);
    if (task.cancelled) throw new Error("cancel wins over handoff");
    task.phase = "preflight";
    this.store.put(task);
    return {
      taskId: task.taskId,
      destination,
      portable: true,
      transferBytes: JSON.stringify(task.verifiedIds).length,
      scope: ["verified results", "remaining work", "artifact checksums", "remaining budget"],
      needsSignIn: task.needsSignIn,
    };
  }

  quiesce(taskId: string, workerId: string, epoch: number): HandoffTask {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    if (task.cancelled) throw new Error("cancel wins over handoff");
    task.phase = "quiescing";
    task.safeToShutdown = false;
    this.store.put(task);
    return task;
  }

  checkpoint(taskId: string, workerId: string, epoch: number): TaskCheckpoint {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    const draft: Omit<TaskCheckpoint, "checksum"> = {
      schemaVersion: 1,
      accountId: task.accountId,
      taskId: task.taskId,
      source: task.destination,
      revision: task.revision,
      remainingWork: [...task.remainingWork],
      verifiedIds: [...task.verifiedIds],
      artifacts: task.verifiedIds.map((id) => ({
        name: `${id}.json`,
        sha256: createHash("sha256").update(id).digest("hex"),
      })),
      effectIds: task.effects.filter((effect) => effect.status === "verified").map((effect) => effect.id),
      remainingBudget: task.remainingBudget,
    };
    assertTransferSafe(draft);
    const checkpoint = { ...draft, checksum: checkpointChecksum(draft) };
    task.checkpoint = checkpoint;
    task.phase = "checkpointed";
    this.store.put(task);
    return checkpoint;
  }

  commit(
    taskId: string,
    destination: HandoffDestination,
    workerId: string,
    epoch: number,
    transferId = randomUUID(),
  ): HandoffTask {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    if (task.cancelled) throw new Error("cancel wins over handoff");
    if (!task.checkpoint) throw new Error("checkpoint required before ownership transfer");
    if (task.checkpoint.checksum !== checkpointChecksum(task.checkpoint)) {
      throw new Error("checkpoint checksum mismatch");
    }
    task.transferId = transferId;
    task.destination = destination;
    task.lease = {
      owner: destination,
      epoch: task.lease.epoch + 1,
      expiresAt: this.now() + this.leaseMs,
      workerId: "",
    };
    task.phase = "committed";
    task.safeToShutdown = false;
    this.store.put(task);
    return task;
  }

  restore(
    taskId: string,
    destination: HandoffDestination,
    workerId: string,
    checkpoint: TaskCheckpoint,
  ): HandoffTask {
    const task = this.require(taskId);
    if (task.cancelled) throw new Error("cancel wins over handoff");
    if (task.phase !== "committed" && task.phase !== "failed") {
      throw new Error("restore requires a committed transfer");
    }
    if (task.lease.owner !== destination) throw new Error("restore destination does not own the lease");
    if (checkpoint.checksum !== checkpointChecksum(checkpoint)) {
      task.phase = "failed";
      this.store.put(task);
      throw new Error("failed restore: checkpoint checksum mismatch");
    }
    if (task.needsSignIn) {
      task.phase = "paused";
      this.store.put(task);
      throw new Error("reauthentication required");
    }
    task.verifiedIds = [...checkpoint.verifiedIds];
    task.remainingWork = [...checkpoint.remainingWork];
    task.remainingBudget = checkpoint.remainingBudget;
    task.revision = checkpoint.revision;
    task.checkpoint = checkpoint;
    task.lease = {
      owner: destination,
      epoch: task.lease.epoch,
      expiresAt: this.now() + this.leaseMs,
      workerId,
    };
    task.phase = "safe_to_shutdown";
    task.safeToShutdown = true;
    this.store.put(task);
    return task;
  }

  acknowledge(taskId: string, workerId: string, epoch: number): HandoffTask {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    if (task.phase !== "safe_to_shutdown" && task.phase !== "restored") {
      throw new Error("destination is not ready");
    }
    task.phase = "running";
    task.safeToShutdown = true;
    this.store.put(task);
    return task;
  }

  cancel(taskId: string): HandoffTask {
    const task = this.require(taskId);
    task.cancelled = true;
    task.phase = "cancelled";
    task.safeToShutdown = false;
    task.lease = { ...task.lease, epoch: task.lease.epoch + 1, workerId: "", expiresAt: this.now() };
    this.store.put(task);
    return task;
  }

  expireLease(taskId: string): HandoffTask {
    const task = this.require(taskId);
    task.lease = { ...task.lease, expiresAt: this.now() - 1, workerId: "" };
    this.store.put(task);
    return task;
  }

  recoverAfterPowerLoss(taskId: string, destination: HandoffDestination, workerId: string): HandoffTask {
    const task = this.require(taskId);
    if (task.cancelled) throw new Error("cancel wins over handoff");
    if (task.lease.expiresAt > this.now() && task.lease.workerId) {
      throw new Error("lease still held");
    }
    if (!task.checkpoint) throw new Error("no uploaded checkpoint");
    if (task.phase === "committed" || task.phase === "checkpointed") {
      if (task.phase === "checkpointed") {
        task.lease = {
          owner: destination,
          epoch: task.lease.epoch + 1,
          expiresAt: this.now() + this.leaseMs,
          workerId: "",
        };
        task.destination = destination;
        task.phase = "committed";
        this.store.put(task);
      }
      return this.restore(taskId, destination, workerId, task.checkpoint);
    }
    throw new Error("power-loss recovery needs a durable checkpoint");
  }

  snapshot(taskId: string): HandoffTask {
    return this.require(taskId);
  }

  applyEffectOnce(taskId: string, effectId: string, workerId: string, epoch: number): boolean {
    const task = this.require(taskId);
    this.assertOwner(task, workerId, epoch);
    const existing = task.effects.find((effect) => effect.id === effectId);
    if (existing?.status === "verified") return false;
    if (existing?.status === "uncertain") throw new Error("uncertain effect needs reconciliation");
    task.effects.push({ id: effectId, kind: "write", status: "verified" });
    this.store.put(task);
    return true;
  }

  private require(taskId: string): HandoffTask {
    const task = this.store.get(taskId);
    if (!task) throw new Error("task not found");
    return task;
  }

  private assertOwner(task: HandoffTask, workerId: string, epoch: number): void {
    if (task.cancelled) throw new Error("cancel wins over handoff");
    if (task.lease.epoch !== epoch) throw new Error("stale worker epoch");
    if (task.lease.expiresAt <= this.now()) throw new Error("lease expired");
    if (task.lease.workerId && task.lease.workerId !== workerId) throw new Error("lease owned by another worker");
  }
}

export function rowIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `row-${String(index + 1).padStart(3, "0")}`);
}
