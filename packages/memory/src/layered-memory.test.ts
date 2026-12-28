import { describe, expect, test } from "bun:test";
import { LayeredMemoryStore } from "./layered-memory.ts";
import { scrubMemorySecrets } from "./secret-scrub.ts";

describe("3-layer persistent memory", () => {
  test("CRUD, search, pin, and layer listing", () => {
    const store = new LayeredMemoryStore();
    const working = store.write({
      layer: "working",
      content: "Current plan: open Notepad",
      sessionId: "s1",
      tags: ["plan"],
    });
    const semantic = store.write({
      layer: "semantic",
      content: "User prefers Notepad for scratch notes",
      tags: ["preference", "notepad"],
    });
    const procedural = store.write({
      layer: "procedural",
      content: "Notepad Save is Ctrl+S",
      tags: ["quirk"],
      skillId: "skill-notepad",
      cacheKey: "cache-1",
    });

    expect(store.list("working")).toHaveLength(1);
    expect(store.search("notepad", "semantic")[0]?.id).toBe(semantic.id);
    store.pin(semantic.id, true);
    expect(store.get(semantic.id)?.pinned).toBe(true);
    store.update(working.id, { content: "Current plan: type hello" });
    expect(store.get(working.id)?.content).toContain("hello");
    expect(store.delete(procedural.id)).toBe(true);
    expect(store.get(procedural.id)).toBeNull();
  });

  test("scrubs secrets before persistence and refuses secret-only rows", () => {
    const store = new LayeredMemoryStore();
    const row = store.write({
      layer: "semantic",
      content: "Wi-Fi password=hunter2 and token sk-abcdefghijklmnopqrstuvwxyz1234",
    });
    expect(row.content).not.toContain("hunter2");
    expect(row.content).not.toContain("sk-abcdefghijklmnopqrstuvwxyz1234");
    expect(scrubMemorySecrets("password=hunter2")).toContain("[secret]");
    expect(() => store.write({ layer: "semantic", content: "password=hunter2" })).not.toThrow();
    const scrubbed = store.search("password")[0];
    expect(scrubbed?.content.includes("hunter2")).toBe(false);
  });

  test("clears working memory per run and reinforces or decays procedural rows", () => {
    const store = new LayeredMemoryStore();
    store.write({ layer: "working", content: "scratch", sessionId: "run-a" });
    store.write({
      layer: "working",
      content: "keep this preference",
      sessionId: "run-a",
      tags: ["keep"],
      pinned: true,
    });
    const archived = store.clearWorking("run-a", true);
    expect(store.list("working")).toHaveLength(0);
    expect(archived).toHaveLength(1);
    expect(store.list("semantic")[0]?.content).toContain("preference");

    const proc = store.write({
      layer: "procedural",
      content: "Chrome address bar is Ctrl+L",
    });
    const stronger = store.reinforce(proc.id);
    expect(stronger?.successes).toBe(1);
    expect((stronger?.confidence ?? 0) > 0.6).toBe(true);
    store.decay(proc.id);
    store.decay(proc.id);
    store.decay(proc.id);
    store.decay(proc.id);
    expect(store.get(proc.id)).toBeNull();
  });
});
