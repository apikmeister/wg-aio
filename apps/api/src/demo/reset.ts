import { createHmac } from "node:crypto";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import { hashPassword } from "../auth/password.js";
import { RUN_DUE_LOCK } from "../due/runner.js";
import { rebuildRollups } from "../reports/rollups.js";
import { runSeedChecks } from "./checks.js";
import { buildSeed, SEED_TABLES, STORY_DAY, STORY_START } from "./seed/index.js";
import type { Rows } from "./seed/index.js";

export type SeedCheckResult = { name: string; status: "passed" | "not-built-yet" };
export type ResetOutcome = { ok: true; now: Date; checks: SeedCheckResult[] } | { ok: false; failedCheck: string };
export type DemoReset = (ctx: { clientIp?: string | undefined }) => Promise<ResetOutcome>;

// sessions and tokens live through a reset; the persona Logins keep their IDs
const KEPT = ["access_token", "rate_limit", "session", "auth_token"];
const PARAM_LIMIT = 60_000;

export function createDemoReset(opts: {
  // the owner connection: the app role may not truncate or rewrite the append-only tables
  pool: Pool;
  personaPassword: string;
  ipSalt: string;
  realNow: () => Date;
  // runs after loading, before the checks; tests use it to spoil a number
  afterLoad?: (q: Pick<PoolClient, "query">) => Promise<void>;
}): DemoReset {
  // hashed once, so every reset loads the very same rows
  let seed: Promise<Rows> | undefined;
  const rows = () => (seed ??= hashPassword(opts.personaPassword).then((passwordHash) => buildSeed({ passwordHash })));

  return async (ctx) => {
    const data = await rows();
    const client = await opts.pool.connect();
    let broken: Error | undefined;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [RUN_DUE_LOCK]);
      await client.query("CREATE TEMP TABLE kept_session ON COMMIT DROP AS SELECT * FROM session");
      await client.query("CREATE TEMP TABLE kept_auth_token ON COMMIT DROP AS SELECT * FROM auth_token");
      const { rows: tables } = await client.query<{ name: string }>(
        "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND NOT (tablename = ANY($1)) ORDER BY 1",
        [KEPT],
      );
      await client.query(`TRUNCATE ${tables.map((t) => `"${t.name}"`).join(", ")} RESTART IDENTITY CASCADE`);

      const db = drizzle(client, { casing: "snake_case" });
      for (const [key, table] of Object.entries(SEED_TABLES)) {
        const list = data[key as keyof Rows] as Record<string, unknown>[];
        const size = Math.max(1, Math.floor(PARAM_LIMIT / Object.keys(getTableColumns(table)).length));
        for (let i = 0; i < list.length; i += size) await db.insert(table).values(list.slice(i, i + size) as never);
      }
      // the cascade emptied these; put back what still has its Login
      await client.query("INSERT INTO session SELECT * FROM kept_session WHERE login_id IN (SELECT id FROM login)");
      await client.query(
        "INSERT INTO auth_token SELECT * FROM kept_auth_token WHERE login_id IS NULL OR login_id IN (SELECT id FROM login)",
      );

      const real = opts.realNow();
      await client.query("INSERT INTO demo_state (id, clock_offset_ms, seeded_at) VALUES (1, $1, $2)", [
        STORY_START.getTime() - real.getTime(),
        real,
      ]);
      await rebuildRollups(client, STORY_DAY);
      await opts.afterLoad?.(client);

      const checked = await runSeedChecks(client, STORY_START);
      if (!checked.ok) {
        await client.query("ROLLBACK");
        console.error(`seed check "${checked.failedCheck}" failed: ${checked.detail}`);
        return { ok: false, failedCheck: checked.failedCheck };
      }
      await client.query(
        "INSERT INTO audit_log (action, ip_hash, real_at, demo_at) VALUES ('demo.reset', $1, $2, $3)",
        [ctx.clientIp ? createHmac("sha256", opts.ipSalt).update(ctx.clientIp).digest("hex") : null, real, STORY_START],
      );
      await client.query("COMMIT");
      return { ok: true, now: STORY_START, checks: checked.results };
    } catch (err) {
      broken = err as Error;
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release(broken);
    }
  };
}
