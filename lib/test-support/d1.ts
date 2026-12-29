/**
 * lib/test-support/d1.ts: for tests only. An in-memory SQLite database behind
 * the D1 shape lib/ledger.ts declares, so the real SQL runs in `node --test`.
 */
import type { D1Database, D1PreparedStatement } from "../ledger.ts";

type SqliteDb = {
  exec(sql: string): void;
  prepare(sql: string): { get(...a: unknown[]): unknown; all(...a: unknown[]): unknown[]; run(...a: unknown[]): { changes: number | bigint } };
};
const plain = (r: unknown) => (r ? { ...(r as object) } : null);

export type TestDb = { db: D1Database; sqlite: SqliteDb; rows: (sql: string) => Record<string, unknown>[] };

export async function testDb(): Promise<TestDb> {
  const specifier = "node:sqlite";
  const mod = (await import(specifier)) as { DatabaseSync: new (path: string) => SqliteDb };
  const sqlite = new mod.DatabaseSync(":memory:");
  const prepare = (sql: string): D1PreparedStatement => {
    let args: unknown[] = [];
    const stmt = {
      bind(...values: unknown[]) {
        args = values;
        return stmt;
      },
      async first() {
        return plain(sqlite.prepare(sql).get(...args));
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...args).map(plain) };
      },
      async run() {
        return { meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } };
      },
    };
    return stmt as unknown as D1PreparedStatement;
  };
  const db = {
    prepare,
    async batch(statements: D1PreparedStatement[]) {
      const out = [];
      for (const s of statements) {
        const { results } = await s.all();
        const { n } = sqlite.prepare("SELECT changes() AS n").get() as { n: number };
        out.push({ results, meta: { changes: Number(n) } });
      }
      return out;
    },
  } as unknown as D1Database;
  return { db, sqlite, rows: (sql) => sqlite.prepare(sql).all().map(plain) as Record<string, unknown>[] };
}

/** A database whose every call fails, as D1 does in an outage. */
export const brokenDb = (): D1Database =>
  ({
    prepare() {
      throw new Error("D1 is down");
    },
    async batch() {
      throw new Error("D1 is down");
    },
  }) as unknown as D1Database;
