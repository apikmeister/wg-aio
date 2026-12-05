import type { Pool } from "pg";

export type DueJob = { name: string; run: () => Promise<void> };
export type RunDue = () => Promise<"done" | "alreadyRunning">;

// Reset demo takes the same lock so no job runs mid-reset
export const RUN_DUE_LOCK = 72_010_001;

export function createDueRunner(pool: Pool, jobs: DueJob[]): RunDue {
  return async () => {
    // session lock, so it has to stay on this one connection
    const client = await pool.connect();
    let broken: Error | undefined;
    try {
      const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [RUN_DUE_LOCK]);
      if (!rows[0]?.ok) return "alreadyRunning";
      try {
        for (const job of jobs) {
          try {
            await job.run();
          } catch (err) {
            console.error(`due job ${job.name} failed`, err);
          }
        }
      } finally {
        await client.query("SELECT pg_advisory_unlock($1)", [RUN_DUE_LOCK]);
      }
      return "done";
    } catch (err) {
      broken = err as Error;
      throw err;
    } finally {
      // a connection that failed mid-lock is thrown away so the lock dies with it
      client.release(broken);
    }
  };
}
