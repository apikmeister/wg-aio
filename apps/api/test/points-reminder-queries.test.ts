import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import type { InTx } from "../src/bookings/no-shows.js";
import { remindExpiring } from "../src/club/lots-due.js";
import { createDb } from "../src/db/client.js";
import * as s from "../src/db/schema/index.js";
import { createOutbox } from "../src/messages/outbox.js";
import { useDb } from "./db.js";
import { makeCustomer, makeOrg, sourceKey } from "./fixtures.js";

const pg = useDb();
const at = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`);

let companyId: string;
let queries = 0;
let db: ReturnType<typeof createDb>;

beforeAll(async () => {
  companyId = (await makeOrg(pg.db)).company.id;
  const counted = new Pool({ connectionString: (pg.appPool.options as { connectionString: string }).connectionString });
  counted.on("connect", (client) => {
    const query = client.query.bind(client) as (...a: unknown[]) => unknown;
    (client as unknown as { query: typeof query }).query = (...a) => (queries++, query(...a));
  });
  db = createDb(counted);
  return () => counted.end();
});

async function member(expires: string, remindedDays: 30 | 7 | null = null) {
  const c = await makeCustomer(pg.db);
  await pg.db.insert(s.pointsLot).values({
    customerId: c.id,
    companyId,
    category: "job_payment",
    amount: 300,
    remaining: 300,
    earnedAt: at("2026-01-03 12:00"),
    availableAt: at("2026-01-10 12:00"),
    expiresAt: at(`${expires} 12:00`),
    qualifying: true,
    status: "available",
    sourceKey: sourceKey(),
    expiryRemindedDays: remindedDays,
  });
  return c.id;
}

async function run(now: string) {
  let txs = 0;
  const inTx: InTx = (work) => (txs++, db.transaction(work));
  const clock = { now: async () => at(now), realNow: () => at(now) };
  const before = queries;
  await remindExpiring(inTx, db, createOutbox({ db, clock }), at(now));
  return { txs, queries: queries - before };
}

const reminders = async (customerId: string) =>
  (
    await pg.db
      .select({ body: s.devInboxMessage.body })
      .from(s.devInboxMessage)
      .where(eq(s.devInboxMessage.toCustomerId, customerId))
  ).map((m) => m.body.slice(0, 47));

describe("Points expiry reminders", () => {
  it("costs one query when the members are only waiting for their 7-day reminder, however many there are", async () => {
    for (let i = 0; i < 10; i++) await member("2027-01-25", 30);
    expect(await run("2027-01-10 10:00")).toEqual({ txs: 0, queries: 1 });
    for (let i = 0; i < 30; i++) await member("2027-01-26", 30);
    expect(await run("2027-01-10 10:01")).toEqual({ txs: 0, queries: 1 });
  });

  it("sends the 30-day one from 10:00, not before", async () => {
    const id = await member("2027-02-15");
    expect(await run("2027-01-16 09:59")).toEqual({ txs: 0, queries: 1 });
    expect((await run("2027-01-16 10:00")).txs).toBe(1);
    expect(await reminders(id)).toEqual(["300 of your WG Club Points expire on 15/02/2027"]);
    expect(await run("2027-01-16 10:01")).toEqual({ txs: 0, queries: 1 });
  });

  it("sends the 7-day one from 10:00, once, and not a missed 30-day one late", async () => {
    const reminded = await member("2027-02-12", 30);
    expect(await run("2027-02-05 09:59")).toEqual({ txs: 0, queries: 1 });
    const missed = await member("2027-02-12");
    expect((await run("2027-02-05 10:00")).txs).toBe(2);
    expect(await reminders(reminded)).toEqual(["300 of your WG Club Points expire on 12/02/2027"]);
    expect(await reminders(missed)).toEqual(["300 of your WG Club Points expire on 12/02/2027"]);
    const [lot] = await pg.db.select().from(s.pointsLot).where(eq(s.pointsLot.customerId, missed));
    expect(lot!.expiryRemindedDays).toBe(7);
    expect(await run("2027-02-05 10:01")).toEqual({ txs: 0, queries: 1 });
  });
});
