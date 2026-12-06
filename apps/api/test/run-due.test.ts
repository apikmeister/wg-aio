import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDueRunner } from "../src/due/runner.js";
import type { DueJob } from "../src/due/runner.js";
import { createKeyRejections } from "../src/http/key-rejections.js";
import { useDb } from "./db.js";
import { config, deps, KEY, SCHEDULER_KEY } from "./support.js";

const pg = useDb();

const appWith = (jobs: DueJob[], overrides = {}, keyRejections = deps.keyRejections) =>
  createApp({ ...config, ...overrides }, { ...deps, runDue: createDueRunner(pg.appPool, jobs), keyRejections });

const call = (app: ReturnType<typeof appWith>, key = SCHEDULER_KEY) =>
  app.request("/api/internal/run-due", { method: "POST", headers: { authorization: `Bearer ${key}` } });

describe("POST /api/internal/run-due", () => {
  it("runs the due jobs with the scheduler key", async () => {
    let ran = 0;
    const res = await call(appWith([{ name: "count", run: async () => void ran++ }]));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "done" });
    expect(ran).toBe(1);
  });

  it("refuses a missing or wrong key, and the API key isn't the scheduler key", async () => {
    let ran = 0;
    const rejections = createKeyRejections(() => {});
    const app = appWith([{ name: "count", run: async () => void ran++ }], {}, rejections);
    expect((await app.request("/api/internal/run-due", { method: "POST" })).status).toBe(401);
    expect((await call(app, "nope")).status).toBe(401);
    expect((await call(app, KEY)).status).toBe(401);
    expect(ran).toBe(0);
    expect(rejections.count("scheduler")).toBe(3);
  });

  it("accepts the next scheduler key during a rotation", async () => {
    const next = "scheduler-next-scheduler-next-scheduler-n";
    const app = appWith([], { schedulerKey: { current: SCHEDULER_KEY, next } });
    expect((await call(app, next)).status).toBe(200);
  });

  it("lets only one of two concurrent calls run", async () => {
    let runs = 0;
    let release!: () => void;
    let started!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const running = new Promise<void>((r) => (started = r));
    const app = appWith([
      {
        name: "slow",
        run: async () => {
          runs++;
          started();
          await gate;
        },
      },
    ]);

    const first = call(app);
    await running;
    const second = await call(app);
    expect(second.status).toBe(202);
    expect(await second.json()).toEqual({ status: "alreadyRunning" });

    release();
    expect((await first).status).toBe(200);
    expect(runs).toBe(1);
  });

  it("keeps going past a failing job and doesn't keep the lock", async () => {
    const ran: string[] = [];
    const app = appWith([
      {
        name: "broken",
        run: async () => {
          throw new Error("boom");
        },
      },
      { name: "fine", run: async () => void ran.push("fine") },
    ]);
    expect((await call(app)).status).toBe(200);
    expect((await call(app)).status).toBe(200);
    expect(ran).toEqual(["fine", "fine"]);
  });
});
