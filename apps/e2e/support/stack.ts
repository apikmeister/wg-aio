import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { MinioContainer } from "@testcontainers/minio";
import type { StartedMinioContainer } from "@testcontainers/minio";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import { Wait } from "testcontainers";
import { ACCESS_CODE, PERSONA_PASSWORD } from "./demo.js";

const repo = (p: string) => fileURLToPath(new URL(`../../../${p}`, import.meta.url));

// the same images the API tests use
const POSTGRES_IMAGE = "postgres:17-alpine";
const MINIO_IMAGE = "pgsty/minio:RELEASE.2026-08-04T00-00-00Z";

// low-entropy test values, never used anywhere real
const API_KEY = "e2e-api-key-".repeat(4);
const SCHEDULER_KEY = "e2e-scheduler-key-".repeat(3);
const CACHE_REFRESH_KEY = "e2e-cache-key-".repeat(4);
const SALT = "e2e-salt-".repeat(5);
const AUTH_SECRET = "e2e-auth-secret-".repeat(3);

async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function loginUrl(container: StartedPostgreSqlContainer, user: string) {
  const url = new URL(container.getConnectionUri());
  url.username = user;
  url.password = "test";
  return url.toString();
}

async function psql(container: StartedPostgreSqlContainer, sql: string) {
  const res = await container.exec(["psql", "-U", container.getUsername(), "-d", container.getDatabase(), "-c", sql]);
  if (res.exitCode !== 0) throw new Error(`psql failed: ${res.output}`);
}

type Proc = { name: string; child: ChildProcess; output: string[] };

function start(name: string, args: string[], env: Record<string, string>, cwd: string): Proc {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: "pipe" });
  const output: string[] = [];
  const keep = (chunk: Buffer) => {
    output.push(chunk.toString());
    if (process.env.E2E_LOGS) process.stdout.write(`[${name}] ${chunk}`);
  };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  return { name, child, output };
}

const hasExited = ({ child }: Proc) => child.exitCode !== null || child.signalCode !== null;

const exitOf = ({ child }: Proc) =>
  new Promise<number | null>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve(child.exitCode);
    else child.once("exit", resolve);
  });

async function finished(proc: Proc) {
  const code = await exitOf(proc);
  if (code !== 0) throw new Error(`${proc.name} exited with ${code}:\n${proc.output.join("")}`);
}

async function halt(proc: Proc, timeoutMs = 10_000) {
  if (hasExited(proc)) return;
  const exit = exitOf(proc);
  proc.child.kill();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), timeoutMs);
  });
  const outcome = await Promise.race([exit, late]);
  clearTimeout(timer);
  if (outcome === "late") {
    proc.child.kill("SIGKILL");
    await exit;
  }
}

async function waitFor(proc: Proc, url: string, timeoutMs = 90_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (hasExited(proc)) throw new Error(`${proc.name} stopped:\n${proc.output.join("")}`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${proc.name} didn't come up at ${url}:\n${proc.output.join("")}`);
}

async function startContainers() {
  // the API tests remove these if this run is killed
  const mine = { "wg.test.pid": String(process.pid) };
  const [pg, minio] = await Promise.allSettled([
    new PostgreSqlContainer(POSTGRES_IMAGE)
      .withLabels(mine)
      // the default health check runs four times a second for as long as the container is up
      .withHealthCheck({ test: ["CMD", "true"], interval: 3_600_000, timeout: 1000, retries: 1 })
      .withWaitStrategy(Wait.forAll([Wait.forLogMessage(/ready to accept connections/, 2), Wait.forListeningPorts()]))
      .start(),
    new MinioContainer(MINIO_IMAGE).withLabels(mine).start(),
  ]);
  if (pg.status === "fulfilled" && minio.status === "fulfilled") return { pg: pg.value, minio: minio.value };
  await Promise.allSettled([pg, minio].flatMap((r) => (r.status === "fulfilled" ? [r.value.stop()] : [])));
  throw pg.status === "rejected" ? pg.reason : (minio as PromiseRejectedResult).reason;
}

// Postgres and MinIO in containers, then the built API in Demo Mode and the built web app
export async function startStack() {
  const { pg, minio } = await startContainers();
  const procs: Proc[] = [];
  const stop = async () => {
    await Promise.all(procs.map((p) => halt(p)));
    await Promise.allSettled([pg.stop(), minio.stop()]);
  };

  try {
    const s3 = new S3Client({
      region: "us-east-1",
      endpoint: minio.getConnectionUrl(),
      forcePathStyle: true,
      credentials: { accessKeyId: minio.getUsername(), secretAccessKey: minio.getPassword() },
    });
    await s3.send(new CreateBucketCommand({ Bucket: "wg-photos" }));
    s3.destroy();

    // a Demo Mode host creates the reset login before migrating, and the app's login after
    await psql(pg, "CREATE ROLE wg_demo_reset LOGIN PASSWORD 'test'");
    const migrate = start(
      "migrate",
      ["dist/migrate.js"],
      { MIGRATE_DATABASE_URL: pg.getConnectionUri() },
      repo("apps/api"),
    );
    procs.push(migrate);
    await finished(migrate);
    await psql(pg, "CREATE ROLE wg_api LOGIN PASSWORD 'test' IN ROLE wg_app");

    const { origins, backendUrl } = await launch(pg, minio, procs);
    await resetDemo(backendUrl, origins.ORIGIN_ROOT);
    return { env: { ...origins, E2E_DATABASE_URL: pg.getConnectionUri() }, stop };
  } catch (err) {
    await stop();
    throw err;
  }
}

// a free port can be taken before the server binds it, so a clash gets fresh ports
async function launch(pg: StartedPostgreSqlContainer, minio: StartedMinioContainer, procs: Proc[], tries = 3) {
  for (let attempt = 1; ; attempt++) {
    const [apiPort, webPort] = await Promise.all([freePort(), freePort()]);
    const origins = {
      ORIGIN_ROOT: `http://localhost:${webPort}`,
      ORIGIN_CLUB: `http://club.localhost:${webPort}`,
      ORIGIN_ADMIN: `http://admin.localhost:${webPort}`,
    };
    const backendUrl = `http://127.0.0.1:${apiPort}`;

    const api = start(
      "api",
      ["dist/server.js"],
      {
        ...origins,
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(apiPort),
        API_KEY,
        SCHEDULER_KEY,
        DEMO_MODE: "true",
        DATABASE_URL: loginUrl(pg, "wg_api"),
        IP_HASH_SALT: SALT,
        AUTH_SECRET,
        WEB_URL: origins.ORIGIN_ROOT,
        CACHE_REFRESH_KEY,
        S3_ENDPOINT: minio.getConnectionUrl(),
        S3_REGION: "us-east-1",
        S3_BUCKET: "wg-photos",
        S3_ACCESS_KEY_ID: minio.getUsername(),
        S3_SECRET_ACCESS_KEY: minio.getPassword(),
        S3_FORCE_PATH_STYLE: "true",
        DEMO_ACCESS_CODE: ACCESS_CODE,
        DEMO_PERSONA_PASSWORD: PERSONA_PASSWORD,
        DEMO_RESET_DATABASE_URL: loginUrl(pg, "wg_demo_reset"),
      },
      repo("apps/api"),
    );

    const nextBin = createRequire(repo("apps/web/package.json")).resolve("next/dist/bin/next");
    const web = start(
      "web",
      [nextBin, "start", "--port", String(webPort)],
      {
        ...origins,
        NODE_ENV: "production",
        NEXT_TELEMETRY_DISABLED: "1",
        BACKEND_URL: backendUrl,
        API_KEY,
        CACHE_REFRESH_KEY,
        DEMO_MODE: "true",
        TRUSTED_PROXY_HOPS: "1",
        // photos go to and come from the bucket directly
        STORAGE_ORIGIN: new URL(minio.getConnectionUrl()).origin,
      },
      repo("apps/web"),
    );
    procs.push(api, web);

    try {
      await Promise.all([
        waitFor(api, `${backendUrl}/api/internal/health`),
        waitFor(web, `${origins.ORIGIN_ROOT}/robots.txt`),
      ]);
      return { origins, backendUrl };
    } catch (err) {
      await Promise.all([halt(api), halt(web)]);
      const clash = [api, web].some((p) => p.output.join("").includes("EADDRINUSE"));
      if (!clash || attempt >= tries) throw err;
    }
  }
}

// Reset demo loads the seed and sets the Demo Clock to the story morning
async function resetDemo(backendUrl: string, rootOrigin: string) {
  const headers = {
    "content-type": "application/json",
    "x-wg-key": API_KEY,
    "x-wg-site": "root",
    "x-wg-client-ip": "203.0.113.50",
    origin: rootOrigin,
    "x-requested-with": "wg-web",
  };
  const enter = await fetch(`${backendUrl}/api/demo/enter`, {
    method: "POST",
    headers,
    body: JSON.stringify({ code: ACCESS_CODE }),
  });
  const access = /__Host-wg_access=[^;]+/.exec(enter.headers.get("set-cookie") ?? "")?.[0];
  if (enter.status !== 204 || !access) throw new Error(`demo enter failed: ${enter.status}`);

  const reset = await fetch(`${backendUrl}/api/demo/reset`, {
    method: "POST",
    headers: { ...headers, cookie: access },
    body: JSON.stringify({ confirm: "RESET" }),
  });
  if (reset.status !== 200) throw new Error(`Reset demo failed: ${reset.status} ${await reset.text()}`);
}
