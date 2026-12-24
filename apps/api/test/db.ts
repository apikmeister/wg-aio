import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, inject } from "vitest";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { createDb } from "../src/db/client.js";
import { databaseUrl, migrationsFolder, TEMPLATE } from "./containers.js";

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

// a database of its own, copied from the migrated one; the app connects as a wg_app member like production does
export async function startDb(before?: Before) {
  const server = inject("postgresUrl");
  const name = `test_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: server });
  await admin.query(`CREATE DATABASE ${name} TEMPLATE ${before ? "template0" : TEMPLATE}`);
  await admin.end();

  const url = databaseUrl(server, name);
  const owner = new Pool({ connectionString: url });
  if (before) {
    await migrateUpTo(owner, before.migration);
    await before.run(owner);
    await migrate(drizzle(owner), { migrationsFolder });
  }
  const appPool = new Pool({ connectionString: loginUrl(url, "wg_api") });

  return {
    owner,
    appPool,
    db: createDb(appPool),
    resetUrl: loginUrl(url, "wg_demo_reset"),
    async stop() {
      await appPool.end();
      await owner.end();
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
