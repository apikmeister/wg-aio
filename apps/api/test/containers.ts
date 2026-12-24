import { fileURLToPath } from "node:url";
import { MinioContainer } from "@testcontainers/minio";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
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
    .start();
  const url = container.getConnectionUri();
  const admin = new Pool({ connectionString: url });
  // a Demo Mode host creates this login before migrating, so the migrations grant it its rights
  await admin.query("CREATE ROLE wg_demo_reset LOGIN PASSWORD 'test'");
  await admin.query(`CREATE DATABASE ${TEMPLATE}`);
  const template = new Pool({ connectionString: databaseUrl(url, TEMPLATE) });
  await migrate(drizzle(template), { migrationsFolder });
  await template.end();
  await admin.query("CREATE ROLE wg_api LOGIN PASSWORD 'test' IN ROLE wg_app");
  await admin.end();
  return { container, url };
}

export default async function setup(project: TestProject) {
  const [postgres, minio] = await Promise.all([startPostgres(), new MinioContainer(MINIO_IMAGE).start()]);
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
