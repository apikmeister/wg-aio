import { eq } from "drizzle-orm";
import type { Client } from "pg";
import { createAuditWriter } from "../audit.js";
import { clubDueJobs } from "../club/due.js";
import { collectJob } from "../jobs/collect.js";
import { insertOnlineDeposit } from "../bookings/checkouts.js";
import { menuFor, pickServices } from "../bookings/menu.js";
import { sweepNoShows } from "../bookings/no-shows.js";
import type { InTx } from "../bookings/no-shows.js";
import { depositRule, totals } from "../bookings/pricing.js";
import { createDb } from "../db/client.js";
import type { Db } from "../db/client.js";
import { booking, bookingLine, customer, job, walkInEntry, vehicle } from "../db/schema/index.js";
import { auditAs } from "../http/actor-audit.js";
import type { ActorAudit } from "../http/actor-audit.js";
import { addVersion, bookedLines, repriced } from "../jobs/agreed-work.js";
import { Conflict } from "../jobs/change.js";
import { coveredSen, loadBill } from "../jobs/bill.js";
import { payBalanceOnline, startCheckout } from "../jobs/checkout.js";
import { extendJob } from "../jobs/overrun.js";
import { newCustomerRow } from "../customers.js";
import { createOutbox } from "../messages/outbox.js";
import { recordSale } from "../showroom/sale.js";
import { discountPctFor } from "../tier-discount.js";
import { mytAt, mytDay } from "../time.js";
import { assignFromQueue } from "../walk-ins/queue.js";
import { playMorning } from "./morning.js";
import { CATEGORY_SERVICES, TARGETS } from "./seed/background.js";
import { FRONT_DESK } from "./seed/builder.js";
import { bayId, BRANCHES, COMPANY, serviceId } from "./seed/catalogue.js";
import { persona, personaLoginId, staffId } from "./seed/people.js";
import { STORY_DAY } from "./seed/story.js";
import { seedId } from "./seed/util.js";

type Query = Pick<Client, "query">;
// a failed check says what it found
// the auth secret derives the QR token hash of any Voucher a check issues
type Check = { name: string; run?: (q: Query, now: Date, authSecret: string) => Promise<string | undefined> };

const one = async <T>(q: Query, sql: string, params: unknown[] = []) => (await q.query(sql, params)).rows[0] as T;

const AHMAD = persona("ahmad").phone;
const FARAH = persona("farah").phone;
const TAN = persona("tan").phone;
const RAJESH = persona("rajesh").phone;
const AHMAD_PAYS = mytAt(STORY_DAY, "20:30");

// story numbers come straight from the demo script
export const SEED_CHECKS: Check[] = [
  {
    name: "Ahmad starts at Gold with 3,460 Points",
    async run(q, now) {
      const row = await one<{ tier: string; q: number; bal: number; pend: number; lots_bal: number; lots_q: number }>(
        q,
        `SELECT c.tier, c.qualifying_points_12m AS q, c.points_balance AS bal, c.points_pending AS pend,
           (SELECT COALESCE(sum(remaining), 0)::int FROM points_lot l WHERE l.customer_id = c.id
              AND l.status = 'available' AND l.available_at <= $2 AND l.expires_at > $2) AS lots_bal,
           (SELECT COALESCE(sum(amount), 0)::int FROM points_lot l WHERE l.customer_id = c.id
              AND l.qualifying AND l.earned_at > $2 - interval '12 months' AND l.earned_at <= $2) AS lots_q
         FROM customer c WHERE c.phone = $1`,
        [AHMAD, now],
      );
      if (!row) return "no Customer";
      const want = { tier: "gold", q: 9140, bal: 3460, pend: 0, lots_bal: 3460, lots_q: 9140 };
      return same(row, want);
    },
  },
  {
    name: "Bay G2 is free for Ahmad at 10:00",
    async run(q) {
      const row = await one<{ n: number }>(
        q,
        `SELECT count(*)::int AS n FROM bay_claim WHERE bay_id = $1 AND time_range && tstzrange($2, $3)`,
        [bayId("chr", "G2"), mytAt("2026-12-12", "10:00"), mytAt("2026-12-12", "20:30")],
      );
      return row.n === 0 ? undefined : `${row.n} claims`;
    },
  },
  {
    name: "Ahmad's Civic bill and online payment",
    run: (q) =>
      storyMorning(q, async (db) => {
        const { civic, problem } = await civicAtReady(db);
        if (!civic) return problem;
        try {
          const { bill, checkout } = await payForCivic(db, civic);
          if (!checkout) return "no payment page";
          const paid = await loadBill(db, civic, AHMAD_PAYS);
          return same(
            { afterDiscount: bill.afterDiscountSen, online: checkout.amountSen, covered: coveredSen(paid) },
            { afterDiscount: 99750, online: 79750, covered: 99750 },
          );
        } catch (e) {
          if (e instanceof Conflict) return `checkout refused: ${e.slug}`;
          throw e;
        }
      }),
  },
  {
    name: "Ahmad earns Points and moves up to Platinum",
    run: (q) =>
      storyMorning(q, async (db) => {
        const collected = await civicCollected(db);
        if (typeof collected === "string") return collected;
        const told = async (events: string[], at: Date, about = "") =>
          (
            await one<{ n: number }>(
              q,
              `SELECT count(*)::int AS n FROM dev_inbox_message m JOIN customer c ON c.id = m.to_customer_id
               WHERE c.phone = $1 AND m.event = ANY($2) AND m.sent_at = $3 AND strpos(m.body, $4) > 0`,
              [AHMAD, events, at, about],
            )
          ).n;
        const row = await one<Record<string, unknown>>(
          q,
          `SELECT c.tier, c.qualifying_points_12m AS q, c.points_pending AS pend FROM customer c WHERE c.phone = $1`,
          [AHMAD],
        );
        const earned = same(
          { ...row, told: await told(["points.earned", "tier.change"], AHMAD_PAYS) },
          { tier: "platinum", q: 10261, pend: 1121, told: 2 },
        );
        if (earned) return earned;
        // the coating starts the Civic's Care Reminder, sent at 10:00 three months on
        const early = mytAt("2027-03-12", "09:59");
        const due = mytAt("2027-03-12", "10:00");
        await clubDueAt(db, early);
        await clubDueAt(db, due);
        const care = (at: Date) => told(["care_reminder.due"], at, "WXY 8812");
        return same({ early: await care(early), due: await care(due) }, { early: 0, due: 1 });
      }),
  },
  {
    name: "Ahmad's Points can be spent a week later",
    run: (q) =>
      storyMorning(q, async (db) => {
        const collected = await civicCollected(db);
        if (typeof collected === "string") return collected;
        const at = mytAt("2026-12-19", "20:30");
        await clubDueAt(db, at);
        const row = await one<Record<string, unknown>>(
          q,
          `SELECT c.points_balance AS bal, c.points_pending AS pend,
             (SELECT COALESCE(sum(remaining), 0)::int FROM points_lot l WHERE l.customer_id = c.id
                AND l.status = 'available' AND l.expires_at > $2) AS lots_bal
           FROM customer c WHERE c.phone = $1`,
          [AHMAD, at],
        );
        return same(row ?? {}, { bal: 2581, pend: 0, lots_bal: 2581 });
      }),
  },
  {
    name: "A missed Booking in Bay F1 becomes a no-show",
    run: (q) =>
      storyMorning(q, async (_db, sweep) => {
        const vios = () =>
          one<{ status: string; outcome: string | null; claims: number }>(
            q,
            `SELECT b.status, b.deposit_outcome AS outcome,
               (SELECT count(*)::int FROM bay_claim WHERE booking_id = b.id) AS claims
             FROM booking b JOIN vehicle v ON v.id = b.vehicle_id WHERE v.plate = 'WTV 1818' AND b.bay_id = $1`,
            [bayId("chr", "F1")],
          );
        await sweep("10:29");
        const early = await vios();
        if (early?.status !== "confirmed") return `${early?.status} at 10:29`;
        await sweep("10:30");
        const missed = same((await vios()) ?? {}, { status: "no_show", outcome: "kept", claims: 0 });
        if (missed) return missed;
        // nothing is pulled into the freed time until someone at the counter does it
        await sweep("10:40");
        const f1 = await one<{ claims: number }>(
          q,
          `SELECT count(*)::int AS claims FROM bay_claim
           WHERE bay_id = $1 AND time_range && tstzrange($2, $3)`,
          [bayId("chr", "F1"), `${STORY_DAY} 10:00+08`, `${STORY_DAY} 13:00+08`],
        );
        return same(f1, { claims: 0 });
      }),
  },
  {
    name: "An overrunning Job pushes the next Booking back",
    run: (q) =>
      storyMorning(q, async (db, sweep) => {
        const at = await sweep("10:40");
        await pullHrv(db, at);
        const axia = await one<{ id: string } | undefined>(
          q,
          "SELECT j.id FROM job j JOIN vehicle v ON v.id = j.vehicle_id WHERE v.plate = 'BPP 7350' AND j.step = 'in_progress'",
        );
        if (!axia) return "the Axia isn't in progress";
        const audit = auditAt(db, at);
        const actorId = staffId("siewling");
        await extendJob(db, outboxAt(db, at), axia.id, 2, {
          actorId,
          now: at,
          auditFor: (subject) => (entry, via) => audit.write({ ...entry, ...subject, actorLoginId: actorId }, {}, via),
        });
        return same(await slotOf(q, "booking", "VCX 5520"), { bay: "F1", slot: "13:00-16:30" });
      }),
  },
  {
    name: "A Walk-in moves into the freed Bay",
    run: (q) =>
      storyMorning(q, async (db, sweep) => {
        await pullHrv(db, await sweep("10:40"));
        return same(await slotOf(q, "job", "VHR 5061"), { bay: "F1", slot: "10:40-12:10" });
      }),
  },
  {
    name: "Rajesh hears his Points are about to expire",
    run: (q) =>
      throwaway(q, "rajesh", async (db) => {
        // his 400 Points expire on 20 Dec; the 30-day reminder went out in November
        const told = async () =>
          (
            await q.query<{ event: string; body: string }>(
              `SELECT m.event, m.body FROM dev_inbox_message m JOIN customer c ON c.id = m.to_customer_id
               WHERE c.phone = $1 AND m.sent_at >= $2 ORDER BY m.sent_at`,
              [RAJESH, mytAt("2026-12-13", "00:00")],
            )
          ).rows;
        await clubDueAt(db, mytAt("2026-12-13", "09:59"));
        if ((await told()).length) return "told before 10:00";
        await clubDueAt(db, mytAt("2026-12-13", "10:00"));
        await clubDueAt(db, mytAt("2026-12-19", "20:30"));
        const sent = await told();
        return same(
          {
            messages: sent.length,
            event: sent[0]?.event,
            points: sent[0]?.body.includes("400"),
            date: sent[0]?.body.includes("20/12/2026"),
          },
          { messages: 1, event: "points.expiring", points: true, date: true },
        );
      }),
  },
  {
    name: "Farah's Points stay frozen during her Refund Request",
    async run(q) {
      const row = await one<{ frozen: number; refunds: number }>(
        q,
        `SELECT
           (SELECT count(*)::int FROM points_lot l WHERE l.customer_id = c.id AND l.status = 'frozen'
              AND l.amount = 1050 AND l.remaining = 1050) AS frozen,
           (SELECT count(*)::int FROM refund_request r JOIN job j ON j.id = r.job_id
              WHERE j.customer_id = c.id AND r.status = 'open' AND r.amount_sen = 105000 AND r.is_full) AS refunds
         FROM customer c WHERE c.phone = $1`,
        [FARAH],
      );
      if (!row) return "no Customer";
      return same(row, { frozen: 1, refunds: 1 });
    },
  },
  {
    name: "Tan isn't a Customer yet",
    async run(q) {
      const row = await one<{ n: number }>(q, "SELECT count(*)::int AS n FROM customer WHERE phone = $1", [TAN]);
      return row.n === 0 ? undefined : "she already exists";
    },
  },
  {
    name: "Tan's C200 sale earns her Pending Points",
    run: (q, now, authSecret) =>
      throwaway(q, "tan_c200", async (db) => {
        const tan = persona("tan");
        const [buyer] = await db
          .insert(customer)
          .values(newCustomerRow({ phone: tan.phone, name: tan.name, messageLanguage: tan.language }, now))
          .returning();
        const audit = auditAt(db, now);
        const actorId = staffId("marcus");
        try {
          const sold = await recordSale(
            db,
            { outbox: outboxAt(db, now), audit, clubOrigin: "https://club.invalid", authSecret },
            {
              listingId: seedId("listing:c200"),
              buyerCustomerId: buyer!.id,
              points: 0,
              payments: [{ method: "bank_transfer", amountSen: 16_880_000, reference: "TT-C200" }],
              actorId,
              now,
              record: auditAs(audit, actorId, { branchId: null, customerId: buyer!.id }),
            },
          );
          const row = await one<{ tier: string; pend: number }>(
            q,
            "SELECT tier, points_pending AS pend FROM customer WHERE id = $1",
            [buyer!.id],
          );
          return same(
            { earned: sold.pointsEarned, until: mytDay(sold.pointsAvailableAt), ...row },
            { earned: 1688, until: "2026-12-26", tier: "silver", pend: 1688 },
          );
        } catch (e) {
          if (e instanceof Conflict) return `sale refused: ${e.slug}`;
          throw e;
        }
      }),
  },
  {
    name: "Points earned at one Company are spent at the other",
    async run(q) {
      const rows = (
        await q.query<{ from_company: string; to_company: string; points: number }>(
          `SELECT l.company_id AS from_company, m.company_id AS to_company, sum(-ml.points)::int AS points
           FROM points_movement m
           JOIN points_movement_lot ml ON ml.movement_id = m.id
           JOIN points_lot l ON l.id = ml.lot_id
           WHERE m.type = 'spend' AND l.company_id <> m.company_id
           GROUP BY 1, 2`,
        )
      ).rows;
      const flow = (from: string, to: string) =>
        rows.find((r) => r.from_company === from && r.to_company === to)?.points ?? 0;
      const a = flow(COMPANY.automotives, COMPANY.detailing);
      const b = flow(COMPANY.detailing, COMPANY.automotives);
      return a > 0 && b > 0 ? undefined : `automotives->detailing ${a}, detailing->automotives ${b}`;
    },
  },
  { name: "The background history adds up", run: checkBackground },
];

const fixedClock = (at: Date) => ({ now: async () => at, realNow: () => at });
const outboxAt = (db: Db, at: Date) => createOutbox({ db, clock: fixedClock(at) });
const auditAt = (db: Db, at: Date) => createAuditWriter({ db, clock: fixedClock(at), ipSalt: "seed-check" });

// work on top of the seed that is undone afterwards
async function throwaway(q: Query, name: string, check: (db: Db) => Promise<string | undefined>) {
  await q.query(`SAVEPOINT ${name}`);
  try {
    return await check(createDb(q as Client));
  } finally {
    await q.query(`ROLLBACK TO SAVEPOINT ${name}`);
  }
}

// the Saturday morning played on top of the seed, then undone; sweep runs the no-show job at a time that day
function storyMorning(
  q: Query,
  check: (db: Db, sweep: (time: string) => Promise<Date>) => Promise<string | undefined>,
) {
  return throwaway(q, "story_morning", async (db) => {
    await playMorning(q);
    return check(db, async (time) => {
      const at = mytAt(STORY_DAY, time);
      await sweepNoShows((work) => work(db), db, { audit: auditAt(db, at) }, at);
      return at;
    });
  });
}

// every WG Club job the scheduler would run at that moment
async function clubDueAt(db: Db, at: Date) {
  const deps = { db, clock: fixedClock(at), audit: auditAt(db, at), outbox: outboxAt(db, at), inTx: inPlace(db) };
  for (const job of clubDueJobs(deps)) await job.run();
}
const inPlace =
  (db: Db): InTx =>
  (work) =>
    work(db);

// someone working on the Civic at the time Ahmad pays, written to the audit log as them
function onCivic(db: Db, civic: typeof job.$inferSelect, actorId: string) {
  const audit = auditAt(db, AHMAD_PAYS);
  const record: ActorAudit = (entry, via) =>
    audit.write({ ...entry, actorLoginId: actorId, branchId: civic.branchId, customerId: civic.customerId }, {}, via);
  return { audit, acting: { now: AHMAD_PAYS, record, actorId } };
}

// he chooses 2,000 Points and no Voucher, through the same rules as the Member App, and pays the rest
async function payForCivic(db: Db, civic: typeof job.$inferSelect) {
  const { acting } = onCivic(db, civic, personaLoginId("ahmad"));
  const { bill, checkout } = await startCheckout(db, civic, { points: 2000 }, acting);
  if (checkout) await payBalanceOnline(db, checkout, "duitnow_qr", acting);
  return { bill, checkout };
}

// paid as the story has it, then the Front Desk hands the Civic back
async function civicCollected(db: Db) {
  const { civic, problem } = await civicAtReady(db);
  if (!civic) return problem;
  try {
    const { checkout } = await payForCivic(db, civic);
    if (!checkout) return "no payment page";
    const { audit, acting } = onCivic(db, civic, staffId(FRONT_DESK.chr));
    await collectJob(db, { outbox: outboxAt(db, AHMAD_PAYS), audit }, civic, acting);
    return civic;
  } catch (e) {
    if (e instanceof Conflict) return `refused: ${e.slug}`;
    throw e;
  }
}

// the Branch Manager pulls the HR-V from the Walk-in Queue into the Bay the no-show left
async function pullHrv(db: Db, at: Date) {
  const [hrv] = await db
    .select({ id: walkInEntry.id })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(eq(vehicle.plate, "VHR 5061"));
  const ctx = { branchId: BRANCHES.chr.id, now: at, byLoginId: staffId("siewling") };
  const deps = { outbox: outboxAt(db, at), audit: auditAt(db, at) };
  await assignFromQueue(db, deps, ctx, { entryId: hrv!.id, bayId: bayId("chr", "F1") });
}

// Ahmad's Civic at 20:30, priced the way booking and check-in price it, with the Deposit paid
async function civicAtReady(db: Db) {
  const [found] = await db
    .select({ job, booking })
    .from(job)
    .innerJoin(booking, eq(booking.id, job.bookingId))
    .where(eq(booking.code, "BSTORYG2"));
  if (!found) return { problem: "Ahmad's Civic isn't in G2" };
  const { job: civic, booking: booked } = found;

  const menu = await menuFor(db, booked.branchId, booked.sizeClass);
  const picked = pickServices(menu, [serviceId("fine_polish"), serviceId("ceramic_coating")]);
  if (!picked.ok) return { problem: picked.message };
  const [owner] = await db.select({ tier: customer.tier }).from(customer).where(eq(customer.id, civic.customerId));
  const price = totals(picked.items, await discountPctFor(db, owner!.tier), await depositRule(db));
  await db.insert(bookingLine).values(
    picked.items.map((item, i) => ({
      bookingId: booked.id,
      seq: i + 1,
      serviceId: item.id,
      priceSen: item.priceSen,
      durationMin: item.durationMin,
    })),
  );
  await insertOnlineDeposit(db, booked, {
    method: "duitnow_qr",
    amountSen: price.depositSen,
    paidAt: mytAt(STORY_DAY, "08:30"),
    sourceKey: "seed-check:civic-deposit",
  });

  const lines = await repriced(db, await bookedLines(db, booked.id), civic.sizeClass);
  await addVersion(db, civic.id, 1, lines, { approval: "in_app", at: mytAt(STORY_DAY, "10:20") });
  const [ready] = await db.update(job).set({ step: "ready" }).where(eq(job.id, civic.id)).returning();
  return { civic: ready! };
}

// where a car's live Booking or Job sits on the story day, as "F1" and "13:00-16:30"
async function slotOf(q: Query, kind: "booking" | "job", plate: string) {
  const range = kind === "booking" ? "b.time_range" : "b.occupied_range";
  const live = kind === "booking" ? "b.status = 'confirmed'" : "b.step <> 'cancelled'";
  const hhmm = (bound: string) => `to_char(${bound}(${range}) AT TIME ZONE 'Asia/Kuala_Lumpur', 'HH24:MI')`;
  return (
    (await one<{ bay: string; slot: string } | undefined>(
      q,
      `SELECT y.code AS bay, ${hhmm("lower")} || '-' || ${hhmm("upper")} AS slot
       FROM ${kind} b JOIN vehicle v ON v.id = b.vehicle_id JOIN bay y ON y.id = b.bay_id
       WHERE v.plate = $1 AND ${live}`,
      [plate],
    )) ?? {}
  );
}

function same(found: Record<string, unknown>, want: Record<string, unknown>) {
  const off = Object.entries(want).filter(([k, v]) => found[k] !== v);
  return off.length ? off.map(([k, v]) => `${k} ${String(found[k])}, expected ${String(v)}`).join("; ") : undefined;
}

const within = (value: number, target: number) => Math.abs(value - target) <= target * 0.05;

async function checkBackground(q: Query) {
  const from = mytAt(TARGETS.firstDay);
  const to = mytAt(TARGETS.lastDay, "23:59");
  const t = await one<Record<string, number>>(
    q,
    `SELECT
       (SELECT count(*) FROM customer)::int AS customers,
       (SELECT count(*) FROM vehicle WHERE NOT is_stock)::int AS vehicles,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2)::int AS jobs,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $3)::int AS chr,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $4)::int AS kd,
       (SELECT count(*) FROM job WHERE collected_at BETWEEN $1 AND $2 AND branch_id = $5)::int AS okr,
       (SELECT COALESCE(sum(amount_sen), 0) FROM payment
          WHERE company_id = $6 AND status = 'succeeded' AND paid_at BETWEEN $1 AND $2)::bigint AS revenue,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded')::int AS counter,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'duitnow_qr')::int AS duitnow,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'credit_card')::int AS credit,
       (SELECT count(*) FROM payment WHERE channel = 'counter' AND status = 'succeeded' AND method = 'debit_card')::int AS debit,
       (SELECT count(*) FROM payment WHERE kind = 'deposit')::int AS deposits,
       (SELECT count(*) FROM payment WHERE kind = 'deposit' AND channel = 'online')::int AS online_deposits,
       (SELECT count(*) FROM booking)::int AS bookings,
       (SELECT count(*) FROM booking WHERE status = 'no_show')::int AS no_shows,
       (SELECT count(*) FROM customer WHERE tier = 'silver')::int AS silver,
       (SELECT count(*) FROM customer WHERE tier = 'gold')::int AS gold,
       (SELECT count(*) FROM customer WHERE tier = 'platinum')::int AS platinum,
       (SELECT count(*) FROM customer WHERE tier = 'black')::int AS black,
       (SELECT count(*) FROM login WHERE customer_id IS NOT NULL)::int AS claimed,
       (SELECT COALESCE(sum(points), 0) FROM points_movement WHERE points > 0)::bigint AS issued,
       (SELECT COALESCE(sum(-points), 0) FROM points_movement WHERE type = 'expire')::bigint AS expired`,
    [from, to, BRANCHES.chr.id, BRANCHES.kd.id, BRANCHES.okr.id, COMPANY.detailing],
  );
  const n = (k: string) => Number(t[k]);
  const share = (k: string, of: string) => n(k) / n(of);
  const tests: [string, number, number][] = [
    ["customers", n("customers"), TARGETS.customers],
    ["vehicles", n("vehicles"), TARGETS.vehicles],
    ["jobs", n("jobs"), TARGETS.jobs],
    ["revenue", n("revenue"), TARGETS.revenueSen],
    ["Cheras share", share("chr", "jobs"), TARGETS.branchShare.chr],
    ["Kota Damansara share", share("kd", "jobs"), TARGETS.branchShare.kd],
    ["Old Klang Road share", share("okr", "jobs"), TARGETS.branchShare.okr],
    ["DuitNow share", share("duitnow", "counter"), TARGETS.methodShare.duitnow_qr],
    ["credit card share", share("credit", "counter"), TARGETS.methodShare.credit_card],
    ["debit card share", share("debit", "counter"), TARGETS.methodShare.debit_card],
    ["online Deposits", share("online_deposits", "deposits"), TARGETS.depositsOnline],
    ["no-shows", share("no_shows", "bookings"), TARGETS.noShowRate],
    ["claimed", share("claimed", "customers"), TARGETS.claimed],
    ["expired Points", share("expired", "issued"), TARGETS.expiredShare],
    ["Silver", n("silver"), TARGETS.tiers.silver],
    ["Gold", n("gold"), TARGETS.tiers.gold],
    ["Platinum", n("platinum"), TARGETS.tiers.platinum],
  ];
  const mix = await jobMix(q, from, to);
  for (const [category, target] of Object.entries(TARGETS.mix)) {
    tests.push([`${category} share`, (mix[category] ?? 0) / n("jobs"), target]);
  }
  const off = tests.filter(([, value, target]) => !within(value, target));
  if (n("black") !== TARGETS.tiers.black) off.push(["Black", n("black"), TARGETS.tiers.black]);
  return off.length ? off.map(([k, v, w]) => `${k} ${round(v)}, target ${round(w)}`).join("; ") : undefined;
}

async function jobMix(q: Query, from: Date, to: Date) {
  const params: unknown[] = [from, to];
  const cases = CATEGORY_SERVICES.map(([category, services]) => {
    params.push(services, category);
    return `WHEN bool_or(s.code::text = ANY($${params.length - 1}::text[])) THEN $${params.length}::text`;
  });
  const { rows } = await q.query<{ category: string; n: number }>(
    `SELECT category, count(*)::int AS n FROM (
       SELECT CASE ${cases.join(" ")} ELSE 'wash' END AS category
       FROM job j
       JOIN agreed_work aw ON aw.job_id = j.id AND aw.status = 'agreed'
       JOIN agreed_work_line l ON l.agreed_work_id = aw.id
       LEFT JOIN quotation_line ql ON ql.id = l.quotation_line_id
       JOIN service s ON s.id = COALESCE(l.service_id, ql.service_id)
       WHERE j.collected_at BETWEEN $1 AND $2
       GROUP BY j.id
     ) x GROUP BY 1`,
    params,
  );
  return Object.fromEntries(rows.map((r) => [r.category, r.n]));
}

const round = (x: number) => (Number.isInteger(x) ? x : Math.round(x * 1000) / 1000);

export async function runSeedChecks(q: Query, now: Date, authSecret: string) {
  // read-only, but run on a throwaway copy of the state all the same
  await q.query("SAVEPOINT seed_checks");
  try {
    const results: { name: string; status: "passed" | "not-built-yet" }[] = [];
    for (const check of SEED_CHECKS) {
      if (!check.run) {
        results.push({ name: check.name, status: "not-built-yet" });
        continue;
      }
      const problem = await check.run(q, now, authSecret);
      if (problem) return { ok: false as const, failedCheck: check.name, detail: problem };
      results.push({ name: check.name, status: "passed" });
    }
    return { ok: true as const, results };
  } finally {
    await q.query("ROLLBACK TO SAVEPOINT seed_checks");
  }
}
