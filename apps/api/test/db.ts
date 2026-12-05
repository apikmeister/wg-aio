import { fileURLToPath } from "node:url";
import { afterAll, beforeAll } from "vitest";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { createDb } from "../src/db/client.js";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

// migrates as the owner, then connects the app as a wg_app member like production does
export async function startDb() {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const owner = new Pool({ connectionString: container.getConnectionUri() });
  await migrate(drizzle(owner), { migrationsFolder });
  await owner.query("CREATE ROLE wg_api LOGIN PASSWORD 'test' IN ROLE wg_app");

  const url = new URL(container.getConnectionUri());
  url.username = "wg_api";
  url.password = "test";
  const appPool = new Pool({ connectionString: url.toString() });

  return {
    owner,
    appPool,
    db: createDb(appPool),
    async stop() {
      await appPool.end();
      await owner.end();
      await container.stop();
    },
  };
}

export function useDb() {
  const pg = {} as Awaited<ReturnType<typeof startDb>>;
  beforeAll(async () => {
    Object.assign(pg, await startDb());
  }, 120_000);
  afterAll(() => pg.stop?.());
  return pg;
}
