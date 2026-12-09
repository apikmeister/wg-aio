import { getTableColumns } from "drizzle-orm";
import { Client, escapeIdentifier } from "pg";
import { createAuditWriter } from "../audit.js";
import { hashPassword } from "../auth/password.js";
import { createClock } from "../clock.js";
import { createDb } from "../db/client.js";
import { RUN_DUE_LOCK } from "../due/runner.js";
import { rebuildAllRollups } from "../reports/rollups.js";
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
  // the wg_demo_reset login: the app's rights plus TRUNCATE
  databaseUrl: string;
  personaPassword: string;
  // derives the QR token hash of every seeded Voucher
  authSecret: string;
  ipSalt: string;
  realNow: () => Date;
}): DemoReset {
  // hashed once, so every reset loads the very same rows
  let seed: Promise<Rows> | undefined;
  const rows = () =>
    (seed ??= hashPassword(opts.personaPassword).then((passwordHash) =>
      buildSeed({ passwordHash, authSecret: opts.authSecret }),
    ));

  return async (ctx) => {
    const data = await rows();
    const client = new Client({ connectionString: opts.databaseUrl });
    await client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [RUN_DUE_LOCK]);
      await client.query("CREATE TEMP TABLE kept_session ON COMMIT DROP AS SELECT * FROM session");
      await client.query("CREATE TEMP TABLE kept_auth_token ON COMMIT DROP AS SELECT * FROM auth_token");
      await client.query("GRANT SELECT ON kept_session, kept_auth_token TO wg_app");
      const { rows: tables } = await client.query<{ name: string }>(
        "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND NOT (tablename = ANY($1)) ORDER BY 1",
        [KEPT],
      );
      const names = tables.map((t) => t.name);
      await client.query(`TRUNCATE ${names.map(escapeIdentifier).join(", ")} CASCADE`);
      // RESTART IDENTITY would need the owner, so the counters go back by hand
      await client.query(
        `SELECT setval(pg_get_serial_sequence(format('%I', table_name), column_name), 1, false)
         FROM information_schema.columns
         WHERE table_schema = 'public' AND is_identity = 'YES' AND table_name = ANY($1)`,
        [names],
      );

      await client.query("SET LOCAL ROLE wg_app");
      const db = createDb(client);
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
      await rebuildAllRollups(db, STORY_DAY);

      const checked = await runSeedChecks(client, STORY_START, opts.authSecret);
      if (!checked.ok) {
        await client.query("ROLLBACK");
        console.error(`seed check "${checked.failedCheck}" failed: ${checked.detail}`);
        return { ok: false, failedCheck: checked.failedCheck };
      }
      const clock = createClock({ db, demoMode: true, realNow: () => real });
      await createAuditWriter({ db, clock, ipSalt: opts.ipSalt }).write({ action: "demo.reset" }, ctx);
      await client.query("COMMIT");
      return { ok: true, now: STORY_START, checks: checked.results };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      await client.end().catch(() => undefined);
    }
  };
}
