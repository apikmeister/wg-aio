import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll } from "vitest";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { createDb } from "../src/db/client.js";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

const loginUrl = (uri: string, username: string) => {
  const url = new URL(uri);
  url.username = username;
  url.password = "test";
  return url.toString();
};

// rows a database already had when the named migration ran on it
export type Before = { migration: string; run: (owner: Pool) => Promise<void> };

async function migrateUpTo(owner: Pool, tag: string) {
  const folder = mkdtempSync(join(tmpdir(), "wg-migrations-"));
  try {
    cpSync(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
    const at = journal.entries.findIndex((e) => e.tag === tag);
    if (at < 0) throw new Error(`no migration ${tag}`);
    writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }));
    await migrate(drizzle(owner), { migrationsFolder: folder });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// migrates as the owner, then connects the app as a wg_app member like production does
export async function startDb(before?: Before) {
  const container = await new PostgreSqlContainer("postgres:17-alpine").start();
  const owner = new Pool({ connectionString: container.getConnectionUri() });
  // a Demo Mode host creates this login before migrating, so the migrations grant it its rights
  await owner.query("CREATE ROLE wg_demo_reset LOGIN PASSWORD 'test'");
  if (before) {
    await migrateUpTo(owner, before.migration);
    await before.run(owner);
  }
  await migrate(drizzle(owner), { migrationsFolder });
  await owner.query("CREATE ROLE wg_api LOGIN PASSWORD 'test' IN ROLE wg_app");

  const appPool = new Pool({ connectionString: loginUrl(container.getConnectionUri(), "wg_api") });

  return {
    owner,
    appPool,
    db: createDb(appPool),
    resetUrl: loginUrl(container.getConnectionUri(), "wg_demo_reset"),
    async stop() {
      await appPool.end();
      await owner.end();
      await container.stop();
    },
  };
}

export function useDb(before?: Before) {
  const pg = {} as Awaited<ReturnType<typeof startDb>>;
  beforeAll(async () => {
    Object.assign(pg, await startDb(before));
  }, 120_000);
  afterAll(() => pg.stop?.());
  return pg;
}
