/**
 * Local SQLite store for compiled skills. Account-scoped files live under the
 * user's skills directory so the desktop can list, edit, and delete them.
 */

import { mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { redactSecrets } from "./secret-redaction.ts";
import type { CompiledSkill } from "./skill-compiler.ts";
import { type SqlDatabase, openSqlite } from "./sqlite-store.ts";

export interface SkillStoreRecord extends CompiledSkill {
  id: string;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function defaultSkillsDir(env: Record<string, string | undefined> = process.env): string {
  const explicit = env.AGENTOS_SKILLS_DIR?.trim();
  if (explicit) return explicit;
  const home = env.HOME?.trim() || homedir();
  if (home) return join(home, ".deadlettersbot", "skills");
  return join(tmpdir(), "agentos-skills");
}

export function skillStorePath(
  dir = defaultSkillsDir(),
  env: Record<string, string | undefined> = process.env,
): string {
  const explicit = env.AGENTOS_SKILL_STORE_PATH?.trim();
  if (explicit) return explicit;
  return join(dir, "skills.sqlite");
}

export class SqliteSkillStore {
  private readonly db: SqlDatabase;

  constructor(path = skillStorePath()) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = openSqlite(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS skills (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  create(skill: CompiledSkill, id = crypto.randomUUID()): SkillStoreRecord {
    const now = new Date().toISOString();
    const record: SkillStoreRecord = {
      ...skill,
      id,
      name: redactSecrets(skill.name).slice(0, 120),
      description: redactSecrets(skill.description).slice(0, 2000),
      createdAt: skill.createdAt || now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO skills (id, name, description, body, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.name,
        record.description,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt,
      );
    return record;
  }

  get(id: string): SkillStoreRecord | null {
    const raw = this.db.prepare("SELECT body FROM skills WHERE id = ?").get(id);
    return this.parse(raw);
  }

  list(): SkillStoreRecord[] {
    return this.db
      .prepare("SELECT body FROM skills ORDER BY updated_at DESC")
      .all()
      .map((row) => this.parse(row))
      .filter((row): row is SkillStoreRecord => Boolean(row));
  }

  search(query: string): SkillStoreRecord[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return this.list();
    return this.list().filter((skill) => {
      const blob =
        `${skill.name} ${skill.description} ${skill.parameters.map((p) => p.name).join(" ")}`.toLowerCase();
      return blob.includes(needle);
    });
  }

  update(
    id: string,
    patch: Partial<Pick<CompiledSkill, "name" | "description" | "parameters" | "steps">>,
  ): SkillStoreRecord | null {
    const current = this.get(id);
    if (!current) return null;
    const next: SkillStoreRecord = {
      ...current,
      ...patch,
      id,
      name: redactSecrets(patch.name ?? current.name).slice(0, 120),
      description: redactSecrets(patch.description ?? current.description).slice(0, 2000),
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare("UPDATE skills SET name = ?, description = ?, body = ?, updated_at = ? WHERE id = ?")
      .run(next.name, next.description, JSON.stringify(next), next.updatedAt, id);
    return next;
  }

  delete(id: string): boolean {
    const existing = this.get(id);
    if (!existing) return false;
    this.db.prepare("DELETE FROM skills WHERE id = ?").run(id);
    return true;
  }

  close(): void {
    this.db.close();
  }

  private parse(raw: unknown): SkillStoreRecord | null {
    if (!raw || typeof raw !== "object") return null;
    const body = asText((raw as Record<string, unknown>).body);
    if (!body) return null;
    try {
      const parsed = JSON.parse(body) as SkillStoreRecord;
      return parsed?.id ? parsed : null;
    } catch {
      return null;
    }
  }
}
