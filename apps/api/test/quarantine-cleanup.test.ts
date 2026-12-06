import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createClock } from "../src/clock.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { quarantineCleanup } from "../src/uploads/cleanup.js";
import { HOUR, MINUTE } from "./auth-support.js";
import { useDb } from "./db.js";
import { config, deps, SCHEDULER_KEY } from "./support.js";
import { useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();

// the run-due endpoint, with the real clock moved on by `later`
function runDueAfter(later: number) {
  const clock = createClock({ db: pg.db, demoMode: false, realNow: () => new Date(Date.now() + later) });
  const job = quarantineCleanup({ db: pg.db, clock, storage: bucket.storage });
  const app = createApp(config, { ...deps, db: pg.db, clock, runDue: createDueRunner(pg.appPool, [job]) });
  return app.request("/api/internal/run-due", {
    method: "POST",
    headers: { authorization: `Bearer ${SCHEDULER_KEY}` },
  });
}

async function issued(status: "issued" | "clean") {
  const [row] = await pg.db
    .insert(s.upload)
    .values({
      purpose: "job_before",
      ownerId: uuid(),
      maxBytes: 100,
      status,
      expiresAt: new Date(Date.now() + 5 * MINUTE),
    })
    .returning();
  return row!;
}

const statusOf = async (id: string) =>
  (await pg.db.select({ status: s.upload.status }).from(s.upload).where(eq(s.upload.id, id)))[0]?.status;

describe("the quarantine cleanup due job", () => {
  it("removes anything left in quarantine after 24 hours, and closes its upload", async () => {
    const abandoned = await issued("issued");
    const done = await issued("clean");
    await bucket.put(`quarantine/${abandoned.id}`, Buffer.from("never completed"));
    await bucket.put(`clean/${done.id}.webp`, Buffer.from("a clean photo"));

    expect((await runDueAfter(23 * HOUR)).status).toBe(200);
    expect(await bucket.exists(`quarantine/${abandoned.id}`)).toBe(true);
    expect(await statusOf(abandoned.id)).toBe("issued");

    expect((await runDueAfter(24 * HOUR + 10 * MINUTE)).status).toBe(200);
    expect(await bucket.keys("quarantine/")).toEqual([]);
    expect(await statusOf(abandoned.id)).toBe("rejected");
    expect(await bucket.exists(`clean/${done.id}.webp`)).toBe(true);
    expect(await statusOf(done.id)).toBe("clean");
  });
});
