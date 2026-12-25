import { fileURLToPath } from "node:url";
import { MinioContainer } from "@testcontainers/minio";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { getContainerRuntimeClient, Wait } from "testcontainers";
import type { TestProject } from "vitest/node";

// MinIO's own images are gone from the registries; this is a community build of it
const MINIO_IMAGE = "pgsty/minio:RELEASE.2026-08-04T00-00-00Z";

export const TEMPLATE = "wg_template";
export const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

export const databaseUrl = (server: string, database: string) => {
  const url = new URL(server);
  url.pathname = `/${database}`;
  return url.toString();
};

declare module "vitest" {
  export interface ProvidedContext {
    postgresUrl: string;
    minio: { endpoint: string; accessKeyId: string; secretAccessKey: string };
  }
}

// the e2e stack uses the same label
const OWNER = "wg.test.pid";
const mine = { [OWNER]: String(process.pid) };

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
};

// Testcontainers only cleans up after a killed run once no other run is going
async function removeLeftovers() {
  const { container } = await getContainerRuntimeClient();
  const left = (await container.list()).filter((c) => c.Labels[OWNER] && !isRunning(Number(c.Labels[OWNER])));
  // another run may be removing the same ones
  await Promise.allSettled(left.map((c) => container.getById(c.Id).remove({ force: true, v: true })));
}

// one migrated database for every file to copy
async function startPostgres() {
  const container = await new PostgreSqlContainer("postgres:17-alpine")
    // nothing here outlives the run, so it needn't reach the disk
    .withCommand(
      ["fsync=off", "synchronous_commit=off", "full_page_writes=off", "max_connections=500"].reduce(
        (args, setting) => [...args, "-c", setting],
        ["postgres"],
      ),
    )
    .withLabels(mine)
    // the default health check runs four times a second for as long as the container is up
    .withHealthCheck({ test: ["CMD", "true"], interval: 3_600_000, timeout: 1000, retries: 1 })
    .withWaitStrategy(Wait.forAll([Wait.forLogMessage(/ready to accept connections/, 2), Wait.forListeningPorts()]))
    .start();
  try {
    return { container, url: await prepare(container.getConnectionUri()) };
  } catch (err) {
    await container.stop();
    throw err;
  }
}

async function prepare(url: string) {
  const admin = new Pool({ connectionString: url });
  // a Demo Mode host creates this login before migrating, so the migrations grant it its rights
  await admin.query("CREATE ROLE wg_demo_reset LOGIN PASSWORD 'test'");
  await admin.query(`CREATE DATABASE ${TEMPLATE}`);
  const template = new Pool({ connectionString: databaseUrl(url, TEMPLATE) });
  await migrate(drizzle(template), { migrationsFolder });
  await template.end();
  await admin.query("CREATE ROLE wg_api LOGIN PASSWORD 'test' IN ROLE wg_app");
  await admin.end();
  return url;
}

export default async function setup(project: TestProject) {
  await removeLeftovers();
  const [pg, store] = await Promise.allSettled([
    startPostgres(),
    new MinioContainer(MINIO_IMAGE).withLabels(mine).start(),
  ]);
  if (pg.status === "rejected" || store.status === "rejected") {
    if (pg.status === "fulfilled") await pg.value.container.stop();
    if (store.status === "fulfilled") await store.value.stop();
    throw pg.status === "rejected" ? pg.reason : (store as PromiseRejectedResult).reason;
  }
  const postgres = pg.value;
  const minio = store.value;
  project.provide("postgresUrl", postgres.url);
  project.provide("minio", {
    endpoint: minio.getConnectionUrl(),
    accessKeyId: minio.getUsername(),
    secretAccessKey: minio.getPassword(),
  });
  return async () => {
    await Promise.all([postgres.container.stop(), minio.stop()]);
  };
}
