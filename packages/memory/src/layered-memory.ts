/**
 * Three-layer persistent memory:
 * - working: current task/session scratchpad (ephemeral)
 * - semantic: durable facts, preferences, app paths, workspace context
 * - procedural: app quirks, workflows, compiled skill/cache associations
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { looksLikeSecret, scrubMemorySecrets } from "./secret-scrub.ts";

export type MemoryLayer = "working" | "semantic" | "procedural";

export interface LayeredMemoryRecord {
  id: string;
  layer: MemoryLayer;
  content: string;
  tags: string[];
  pinned: boolean;
  source: string;
  createdAt: string;
  updatedAt: string;
  sessionId?: string;
  skillId?: string;
  cacheKey?: string;
  successes: number;
  failures: number;
  confidence: number;
}

export interface LayeredMemoryInput {
  layer: MemoryLayer;
  content: string;
  tags?: string[];
  pinned?: boolean;
  source?: string;
  sessionId?: string;
  skillId?: string;
  cacheKey?: string;
}

export interface LayeredMemorySnapshot {
  working: LayeredMemoryRecord[];
  semantic: LayeredMemoryRecord[];
  procedural: LayeredMemoryRecord[];
}

const DECAY = 0.15;
const REINFORCE = 0.12;
const INVALIDATE_BELOW = 0.2;

function stamp(): string {
  return new Date().toISOString();
}

function cleanTags(tags: string[] | undefined): string[] {
  return [
    ...new Set(
      (tags ?? []).map((tag) => scrubMemorySecrets(tag.trim()).slice(0, 40)).filter(Boolean),
    ),
  ].slice(0, 16);
}

export class LayeredMemoryStore {
  private rows = new Map<string, LayeredMemoryRecord>();

  constructor(private readonly path?: string) {
    if (path) this.load();
  }

  write(input: LayeredMemoryInput): LayeredMemoryRecord {
    const content = scrubMemorySecrets(input.content.trim());
    if (!content) throw new Error("Memory content is empty after secret scrubbing.");
    if (looksLikeSecret(input.content) && content === "[secret]") {
      throw new Error("Refusing to persist a secret as memory.");
    }
    const now = stamp();
    const record: LayeredMemoryRecord = {
      id: crypto.randomUUID(),
      layer: input.layer,
      content: content.slice(0, 4000),
      tags: cleanTags(input.tags),
      pinned: input.pinned === true,
      source: scrubMemorySecrets(input.source ?? "user").slice(0, 80),
      createdAt: now,
      updatedAt: now,
      successes: 0,
      failures: 0,
      confidence: input.layer === "procedural" ? 0.6 : 1,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.skillId ? { skillId: input.skillId } : {}),
      ...(input.cacheKey ? { cacheKey: input.cacheKey } : {}),
    };
    this.rows.set(record.id, record);
    this.persist();
    return record;
  }

  get(id: string): LayeredMemoryRecord | null {
    return this.rows.get(id) ?? null;
  }

  list(layer?: MemoryLayer): LayeredMemoryRecord[] {
    return [...this.rows.values()]
      .filter((row) => (layer ? row.layer === layer : true))
      .sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt),
      );
  }

  search(query: string, layer?: MemoryLayer): LayeredMemoryRecord[] {
    const needle = query.trim().toLowerCase();
    const rows = this.list(layer);
    if (!needle) return rows;
    return rows.filter((row) => {
      const blob =
        `${row.content} ${row.tags.join(" ")} ${row.skillId ?? ""} ${row.cacheKey ?? ""}`.toLowerCase();
      return blob.includes(needle);
    });
  }

  update(
    id: string,
    patch: Partial<Pick<LayeredMemoryRecord, "content" | "tags" | "pinned">>,
  ): LayeredMemoryRecord | null {
    const current = this.rows.get(id);
    if (!current) return null;
    const content =
      patch.content !== undefined ? scrubMemorySecrets(patch.content.trim()) : current.content;
    if (!content) throw new Error("Memory content is empty after secret scrubbing.");
    const next: LayeredMemoryRecord = {
      ...current,
      content: content.slice(0, 4000),
      tags: patch.tags ? cleanTags(patch.tags) : current.tags,
      pinned: patch.pinned ?? current.pinned,
      updatedAt: stamp(),
    };
    this.rows.set(id, next);
    this.persist();
    return next;
  }

  pin(id: string, pinned = true): LayeredMemoryRecord | null {
    return this.update(id, { pinned });
  }

  delete(id: string): boolean {
    const existed = this.rows.delete(id);
    if (existed) this.persist();
    return existed;
  }

  /** Working memory is cleared or archived at the end of a run. */
  clearWorking(sessionId?: string, archiveToSemantic = false): LayeredMemoryRecord[] {
    const archived: LayeredMemoryRecord[] = [];
    for (const row of [...this.rows.values()]) {
      if (row.layer !== "working") continue;
      if (sessionId && row.sessionId && row.sessionId !== sessionId) continue;
      if (archiveToSemantic && (row.pinned || row.tags.includes("keep"))) {
        archived.push(
          this.write({
            layer: "semantic",
            content: row.content,
            tags: row.tags,
            pinned: row.pinned,
            source: "working-archive",
          }),
        );
      }
      this.rows.delete(row.id);
    }
    this.persist();
    return archived;
  }

  reinforce(id: string): LayeredMemoryRecord | null {
    const current = this.rows.get(id);
    if (!current || current.layer !== "procedural") return current ?? null;
    const next: LayeredMemoryRecord = {
      ...current,
      successes: current.successes + 1,
      confidence: Math.min(1, current.confidence + REINFORCE),
      updatedAt: stamp(),
    };
    this.rows.set(id, next);
    this.persist();
    return next;
  }

  decay(id: string): LayeredMemoryRecord | null {
    const current = this.rows.get(id);
    if (!current || current.layer !== "procedural") return current ?? null;
    const confidence = Math.max(0, current.confidence - DECAY);
    if (confidence < INVALIDATE_BELOW && !current.pinned) {
      this.rows.delete(id);
      this.persist();
      return null;
    }
    const next: LayeredMemoryRecord = {
      ...current,
      failures: current.failures + 1,
      confidence,
      updatedAt: stamp(),
    };
    this.rows.set(id, next);
    this.persist();
    return next;
  }

  snapshot(): LayeredMemorySnapshot {
    return {
      working: this.list("working"),
      semantic: this.list("semantic"),
      procedural: this.list("procedural"),
    };
  }

  private load(): void {
    if (!this.path) return;
    try {
      const parsed = JSON.parse(readFileSync(this.path, "utf8")) as LayeredMemorySnapshot;
      for (const layer of ["working", "semantic", "procedural"] as const) {
        for (const row of parsed[layer] ?? []) this.rows.set(row.id, row);
      }
    } catch {
      this.rows.clear();
    }
  }

  private persist(): void {
    if (!this.path) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, `${JSON.stringify(this.snapshot(), null, 2)}\n`, "utf8");
  }
}
