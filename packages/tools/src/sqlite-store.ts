/**
 * Portable SQLite handle for host-lane caches.
 * Uses bun:sqlite in Bun and node:sqlite in Node 22, with no native addon.
 */

import { createRequire } from "node:module";

export interface SqlStatement {
  run: (...params: unknown[]) => unknown;
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
}

export interface SqlDatabase {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqlStatement;
  close: () => void;
}

const require = createRequire(import.meta.url);

function wrapNode(db: {
  exec: (sql: string) => void;
  prepare: (sql: string) => {
    run: (...params: unknown[]) => unknown;
    get: (...params: unknown[]) => unknown;
    all: (...params: unknown[]) => unknown[];
  };
  close: () => void;
}): SqlDatabase {
  return {
    exec: (sql) => db.exec(sql),
    prepare: (sql) => {
      const stmt = db.prepare(sql);
      return {
        run: (...params) => stmt.run(...params),
        get: (...params) => stmt.get(...params),
        all: (...params) => stmt.all(...params),
      };
    },
    close: () => db.close(),
  };
}

/** Open a SQLite database at `path` (`:memory:` is valid). */
export function openSqlite(path: string): SqlDatabase {
  try {
    const bun = require("bun:sqlite") as {
      Database: new (
        filename: string,
      ) => {
        exec: (sql: string) => void;
        prepare: (sql: string) => SqlStatement;
        close: () => void;
      };
    };
    const db = new bun.Database(path);
    return {
      exec: (sql) => db.exec(sql),
      prepare: (sql) => db.prepare(sql),
      close: () => db.close(),
    };
  } catch {
    const node = require("node:sqlite") as {
      DatabaseSync: new (
        filename: string,
      ) => {
        exec: (sql: string) => void;
        prepare: (sql: string) => {
          run: (...params: unknown[]) => unknown;
          get: (...params: unknown[]) => unknown;
          all: (...params: unknown[]) => unknown[];
        };
        close: () => void;
      };
    };
    return wrapNode(new node.DatabaseSync(path));
  }
}
