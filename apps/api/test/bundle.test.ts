import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { Pool } from "pg";
import { bundle } from "../scripts/bundle.js";
import { databaseUrl, migrationsFolder } from "./containers.js";
import { KEY, SCHEDULER_KEY } from "./support.js";

// inside apps/api, so the bundle still finds sharp in node_modules
const apiDir = fileURLToPath(new URL("..", import.meta.url));
let root: string;
let server: ChildProcess | undefined;
let base: string;
let env: Record<string, string>;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

const run = (args: string[], extra: Record<string, string>) =>
  spawn(process.execPath, ["--enable-source-maps", ...args], {
    cwd: root,
    env: { ...process.env, ...extra },
    stdio: ["ignore", "inherit", "inherit"],
  });

const exited = (p: ChildProcess) => new Promise((r) => p.once("exit", r));

const loginUrl = (uri: string, username: string) => {
  const url = new URL(uri);
  url.username = username;
  url.password = "test";
  return url.toString();
};

beforeAll(async () => {
  root = mkdtempSync(join(apiDir, ".bundle-test-"));
  await bundle(join(root, "dist"));
  cpSync(migrationsFolder, join(root, "drizzle"), { recursive: true });

  const name = `bundle_${randomUUID().replaceAll("-", "")}`;
  const admin = new Pool({ connectionString: inject("postgresUrl") });
  await admin.query(`CREATE DATABASE ${name} TEMPLATE template0`);
  await admin.end();
  const url = databaseUrl(inject("postgresUrl"), name);

  expect(await exited(run([join(root, "dist", "migrate.js")], { MIGRATE_DATABASE_URL: url }))).toBe(0);

  const port = await freePort();
  const minio = inject("minio");
  env = {
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: String(port),
    API_KEY: KEY,
    SCHEDULER_KEY,
    DATABASE_URL: loginUrl(url, "wg_api"),
    IP_HASH_SALT: "test-salt-test-salt-test-salt-te",
    AUTH_SECRET: "test-auth-secret-test-auth-secret",
    ORIGIN_ROOT: "https://wg.test",
    ORIGIN_CLUB: "https://club.wg.test",
    ORIGIN_ADMIN: "https://admin.wg.test",
    WEB_URL: "http://web.test",
    CACHE_REFRESH_KEY: "cache-key-cache-key-cache-key-cache-key",
    S3_ENDPOINT: minio.endpoint,
    S3_REGION: "us-east-1",
    S3_BUCKET: "unused",
    S3_ACCESS_KEY_ID: minio.accessKeyId,
    S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
  };
  server = run([join(root, "dist", "server.js")], env);
  base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    const up = await fetch(`${base}/api/internal/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) break;
    if (i > 300 || server.exitCode !== null) throw new Error("bundled server did not start");
    await new Promise((r) => setTimeout(r, 50));
  }
}, 120_000);

afterAll(async () => {
  if (server && server.exitCode === null) {
    server.kill();
    await exited(server);
  }
  if (root) rmSync(root, { recursive: true, force: true });
});

describe("the bundled backend", () => {
  it("builds one file per entry, with source maps", () => {
    expect(readdirSync(join(root, "dist")).sort()).toEqual([
      "migrate.js",
      "migrate.js.map",
      "server.js",
      "server.js.map",
      "serverless.js",
      "serverless.js.map",
    ]);
  });

  it("migrates from the shipped drizzle folder and serves public data", async () => {
    const headers = { "x-wg-key": KEY, "x-wg-site": "root", "x-wg-client-ip": "203.0.113.7" };
    for (const path of ["/api/public/clock", "/api/public/branches", "/api/public/listings"]) {
      const res = await fetch(`${base}${path}`, { headers });
      expect(res.status, path).toBe(200);
    }
  });

  it("loads the serverless entry with sharp left outside the bundle", async () => {
    const entry = pathToFileURL(join(root, "dist", "serverless.js")).href;
    const check = `const m = await import(${JSON.stringify(entry)}); process.exit(typeof m.default.fetch === "function" ? 0 : 1)`;
    expect(await exited(run(["--input-type=module", "-e", check], env))).toBe(0);
  });
});
