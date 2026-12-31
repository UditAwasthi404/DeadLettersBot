import { describe, expect, test } from "bun:test";
import { HandoffEngine, MemoryHandoffStore, assertTransferSafe, rowIds } from "./handoff.ts";

function engine() {
  return new HandoffEngine(new MemoryHandoffStore(), () => 1_000, 30_000);
}

function processUntil(handoff: HandoffEngine, taskId: string, workerId: string, epoch: number, count: number) {
  const task = handoff.snapshot(taskId);
  for (const id of task.remainingWork.slice(0, count)) {
    handoff.verifyUnit(taskId, id, workerId, epoch);
  }
}

describe("task handoff", () => {
  test("moves a 500-row job at row 150 in both directions", () => {
    const handoff = engine();
    const work = rowIds(500);
    handoff.start({
      taskId: "job-500",
      accountId: "acct",
      destination: "local_vm",
      work,
      budget: 500,
      workerId: "local-1",
    });
    processUntil(handoff, "job-500", "local-1", 1, 150);
    handoff.preflight("job-500", "cloud_vm");
    handoff.quiesce("job-500", "local-1", 1);
    const checkpoint = handoff.checkpoint("job-500", "local-1", 1);
    expect(checkpoint.verifiedIds).toHaveLength(150);
    expect(checkpoint.remainingWork[0]).toBe("row-151");
    const committed = handoff.commit("job-500", "cloud_vm", "local-1", 1);
    expect(committed.lease.epoch).toBe(2);
    const restored = handoff.restore("job-500", "cloud_vm", "cloud-1", checkpoint);
    expect(restored.safeToShutdown).toBe(true);
    expect(restored.taskId).toBe("job-500");
    expect(restored.remainingBudget).toBe(350);
    handoff.acknowledge("job-500", "cloud-1", 2);
    processUntil(handoff, "job-500", "cloud-1", 2, 350);
    const finished = handoff.snapshot("job-500");
    expect(finished.verifiedIds).toHaveLength(500);
    expect(new Set(finished.verifiedIds).size).toBe(500);

    handoff.preflight("job-500", "local_vm");
    // Reverse after completion is a no-op remaining set; start a second job for the reverse path.
    const reverse = engine();
    reverse.start({
      taskId: "job-500-back",
      accountId: "acct",
      destination: "cloud_vm",
      work,
      budget: 500,
      workerId: "cloud-1",
    });
    processUntil(reverse, "job-500-back", "cloud-1", 1, 150);
    reverse.quiesce("job-500-back", "cloud-1", 1);
    const back = reverse.checkpoint("job-500-back", "cloud-1", 1);
    reverse.commit("job-500-back", "local_vm", "cloud-1", 1);
    const local = reverse.restore("job-500-back", "local_vm", "local-2", back);
    expect(local.remainingWork[0]).toBe("row-151");
    reverse.acknowledge("job-500-back", "local-2", 2);
    processUntil(reverse, "job-500-back", "local-2", 2, 350);
    expect(reverse.snapshot("job-500-back").verifiedIds).toHaveLength(500);
  });

  test("lost power uses the last uploaded checkpoint after lease expiry", () => {
    const handoff = engine();
    handoff.start({
      taskId: "power",
      accountId: "acct",
      destination: "local_vm",
      work: rowIds(20),
      budget: 20,
      workerId: "local-1",
    });
    processUntil(handoff, "power", "local-1", 1, 7);
    handoff.checkpoint("power", "local-1", 1);
    handoff.expireLease("power");
    const recovered = handoff.recoverAfterPowerLoss("power", "cloud_vm", "cloud-1");
    expect(recovered.verifiedIds).toHaveLength(7);
    expect(recovered.remainingWork[0]).toBe("row-008");
    expect(recovered.safeToShutdown).toBe(true);
  });

  test("duplicate delivery does not repeat a verified effect", () => {
    const handoff = engine();
    handoff.start({
      taskId: "dup",
      accountId: "acct",
      destination: "cloud_vm",
      work: ["row-001"],
      budget: 1,
      workerId: "cloud-1",
    });
    expect(handoff.applyEffectOnce("dup", "send-1", "cloud-1", 1)).toBe(true);
    expect(handoff.applyEffectOnce("dup", "send-1", "cloud-1", 1)).toBe(false);
  });

  test("stale workers and failed restores are rejected", () => {
    const handoff = engine();
    handoff.start({
      taskId: "stale",
      accountId: "acct",
      destination: "local_vm",
      work: rowIds(3),
      budget: 3,
      workerId: "local-1",
    });
    handoff.verifyUnit("stale", "row-001", "local-1", 1);
    const checkpoint = handoff.checkpoint("stale", "local-1", 1);
    handoff.commit("stale", "cloud_vm", "local-1", 1);
    expect(() => handoff.verifyUnit("stale", "row-002", "local-1", 1)).toThrow(/stale worker epoch/);
    expect(() =>
      handoff.restore("stale", "cloud_vm", "cloud-1", { ...checkpoint, checksum: "deadbeef" }),
    ).toThrow(/checksum/);
  });

  test("cancel wins over handoff and secrets never transfer", () => {
    const handoff = engine();
    handoff.start({
      taskId: "cancel",
      accountId: "acct",
      destination: "local_vm",
      work: rowIds(2),
      budget: 2,
      workerId: "local-1",
    });
    handoff.cancel("cancel");
    expect(() => handoff.preflight("cancel", "cloud_vm")).toThrow(/cancel wins/);
    expect(() => assertTransferSafe({ apiKey: "secret" })).toThrow(/secret/);
  });
});
