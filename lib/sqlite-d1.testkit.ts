/**
 * lib/sqlite-d1.testkit.ts — FOR TESTS ONLY. A D1Database that is real SQLite
 * underneath (node:sqlite, in memory), so a test runs the same SQL the worker
 * runs. Nothing in app/ or in a non-test lib file may import this.
 */
import { createRequire } from "node:module";
import type { D1Database } from "./ledger.ts";

type SqliteStatement = { get(...p: unknown[]): unknown; run(...p: unknown[]): { changes: number | bigint }; all(...p: unknown[]): unknown[] };
type Sqlite = { prepare(sql: string): SqliteStatement; exec(sql: string): void };

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as { DatabaseSync: new (path: string) => Sqlite };

const plain = <T,>(row: unknown): T => ({ ...(row as object) }) as T;

export type SqliteD1 = {
  db: D1Database;
  /** The SQLite handle, for a test to set up or look at rows directly. */
  sql: Sqlite;
  /** How many SELECT statements ran. */
  reads: () => number;
  /** How many INSERT / UPDATE / DELETE statements ran. */
  writes: () => number;
};

/**
 * `schema`: SQL to run first (a migration file's text, a CREATE TABLE).
 * `failReads` / `failWrites`: every such statement throws, as D1 does when it
 * is down.
 */
export function sqliteD1(opts: { schema?: string[]; failReads?: boolean; failWrites?: boolean } = {}): SqliteD1 {
  const sql = new DatabaseSync(":memory:");
  for (const s of opts.schema ?? []) sql.exec(s);
  let reads = 0;
  let writes = 0;
  const prepare = (query: string) => {
    let params: unknown[] = [];
    const exec = <T,>(work: (s: SqliteStatement) => T): T => {
      if (/^\s*SELECT/i.test(query)) {
        reads++;
        if (opts.failReads) throw new Error("D1_ERROR: Network connection lost.");
      } else if (/^\s*(INSERT|UPDATE|DELETE)/i.test(query)) {
        writes++;
        if (opts.failWrites) throw new Error("D1_ERROR: Network connection lost.");
      }
      return work(sql.prepare(query));
    };
    const stmt = {
      bind(...values: unknown[]) { params = values; return stmt; },
      async first<T>() { const r = exec((s) => s.get(...params)); return r ? plain<T>(r) : null; },
      async run() { const r = exec((s) => s.run(...params)); return { meta: { changes: Number(r.changes) } }; },
      async all<T>() { return { results: exec((s) => s.all(...params)).map((r) => plain<T>(r)) }; },
    };
    return stmt;
  };
  const db = {
    prepare,
    // As D1 does: each statement runs, and the answers come back in order.
    async batch(stmts: { all(): Promise<unknown>; run(): Promise<unknown> }[]) {
      const out = [];
      for (const s of stmts) out.push(await s.all());
      return out;
    },
  };
  return { db: db as unknown as D1Database, sql, reads: () => reads, writes: () => writes };
}
