import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createClock } from "../src/clock.js";
import { startDb } from "./db.js";

let pg: Awaited<ReturnType<typeof startDb>>;
beforeAll(async () => {
  pg = await startDb();
}, 120_000);
afterAll(() => pg?.stop());
beforeEach(() => pg.owner.query("DELETE FROM demo_state"));

const real = new Date("2027-03-01T02:00:00Z");
const realNow = () => real;
const DAY = 24 * 60 * 60 * 1000;

describe("clock.now()", () => {
  it("is real time outside Demo Mode, whatever demo_state says", async () => {
    await pg.owner.query("INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1)", [3 * DAY]);
    const clock = createClock({ db: pg.db, demoMode: false, realNow });
    expect(await clock.now()).toEqual(real);
  });

  it("adds the demo_state offset in Demo Mode", async () => {
    await pg.owner.query("INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1)", [3 * DAY]);
    const clock = createClock({ db: pg.db, demoMode: true, realNow });
    expect(await clock.now()).toEqual(new Date("2027-03-04T02:00:00Z"));
  });

  it("runs behind real time when the offset is negative", async () => {
    // Reset demo after the story date has passed
    await pg.owner.query("INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1)", [-79 * DAY]);
    const clock = createClock({ db: pg.db, demoMode: true, realNow });
    expect(await clock.now()).toEqual(new Date("2026-12-12T02:00:00Z"));
  });

  it("is real time in Demo Mode before the demo has ever been seeded", async () => {
    const clock = createClock({ db: pg.db, demoMode: true, realNow });
    expect(await clock.now()).toEqual(real);
  });
});
