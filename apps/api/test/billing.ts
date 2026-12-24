import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, expect } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import * as s from "../src/db/schema/index.js";
import type { Language } from "@wg/contract";
import { json, makeStaff, myt, signInByOtp, signInStaff } from "./auth-support.js";
import type { AuthApp } from "./auth-support.js";
import type { startDb } from "./db.js";
import { makeBranch, makeCustomer, makeVehicle } from "./fixtures.js";

export { myt };
export type { Language };
type Pg = Awaited<ReturnType<typeof startDb>>;
export type Step = (typeof s.job.$inferInsert)["step"];
export type Who = { id: string; cookie: string };
export type ClubCustomer = { cookie: string; phone: string; customerId: string };
type Line = Omit<typeof s.agreedWorkLine.$inferInsert, "agreedWorkId" | "durationMin">;
type LotSpec = { points: number; expires: string; status?: "available" | "pending" | "frozen"; company?: string };
type VoucherSpec = Partial<typeof s.voucher.$inferInsert> & { covers: unknown };

export const TODAY = "2026-12-12";
// what the test clock reads: Sat 12 Dec 2026, 08:00 MYT
export const NOW = new Date(myt(`${TODAY} 08:00`));

export const PIN = "111111";

export const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;

// two Companies, two Branches, the Staff of each role and a Ready-to-bill Job maker
export function billingWorld(pg: Pg, t: AuthApp) {
  const ids = {} as Record<"detailing" | "automotives" | "branch" | "otherBranch", string>;
  const bays: string[] = [];
  const SERVICE = {} as Record<"polish" | "coating" | "ppf", string>;
  const staff = {} as Record<"desk" | "manager" | "owner" | "otherManager" | "detailer" | "sales", Who>;
  const ownManager = {} as Who & { customerId: string };

  beforeAll(async () => {
    const [detailing, automotives] = await pg.db
      .insert(s.company)
      .values([
        { code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" },
        { code: "wg_automotives", legalName: "Wheelersgate Automotives", displayName: "Wheelersgate Automotives" },
      ])
      .returning();
    ids.detailing = detailing!.id;
    ids.automotives = automotives!.id;
    const service = (code: string, en: string, isAddon: boolean, film = false) => ({
      code,
      name: { en },
      bayType: film ? ("film" as const) : ("general" as const),
      pricing: film ? ("quotation" as const) : ("size_class" as const),
      isAddon,
      isWash: false,
      startsCareReminder: false,
      givesWarranty: film,
      bookableOnline: !film,
      sort: 1,
    });
    const [polish, coating, ppf] = await pg.db
      .insert(s.service)
      .values([
        service("fine_polish", "Fine Polish", false),
        service("ceramic_coating", "Ceramic Coating", true),
        service("full_ppf", "Full Car PPF", false, true),
      ])
      .returning();
    SERVICE.polish = polish!.id;
    SERVICE.coating = coating!.id;
    SERVICE.ppf = ppf!.id;

    const main = await makeBranch(pg.db, ids.detailing, 150);
    ids.branch = main.branch.id;
    bays.push(...main.bays.map((b) => b.id));
    ids.otherBranch = (await makeBranch(pg.db, ids.detailing)).branch.id;

    const signIn = async (...args: Parameters<typeof makeStaff>): Promise<Who> => {
      const row = await makeStaff(...args);
      return { id: row.id, cookie: await signInStaff(t, row.email!) };
    };
    staff.desk = await signIn(pg.db, "front_desk", ids.branch);
    staff.manager = await signIn(pg.db, "branch_manager", ids.branch);
    staff.owner = await signIn(pg.db, "owner", null);
    staff.otherManager = await signIn(pg.db, "branch_manager", ids.otherBranch);
    staff.detailer = await signIn(pg.db, "detailer", ids.branch);
    staff.sales = await signIn(pg.db, "sales", null);
    const own = await makeCustomer(pg.db);
    Object.assign(ownManager, {
      customerId: own.id,
      ...(await signIn(pg.db, "branch_manager", ids.branch, { customerId: own.id, phone: own.phone })),
    });
  });

  async function makeClubCustomer(
    language: Language = "en",
    tier: "silver" | "gold" = "silver",
  ): Promise<ClubCustomer> {
    const { cookie, me, phone } = await signInByOtp(t, pg.db);
    await pg.db.update(s.customer).set({ messageLanguage: language, tier }).where(eq(s.customer.id, me.customerId!));
    return { cookie, phone, customerId: me.customerId! };
  }

  const lines = {
    polish: (): Line => ({ serviceId: SERVICE.polish, priceSen: 52000, tierDiscountable: true }),
    coating: (): Line => ({ serviceId: SERVICE.coating, priceSen: 53000, tierDiscountable: true }),
    quoted: (priceSen: number, quotationLineId: string = uuid()): Line => ({
      quotationLineId,
      priceSen,
      tierDiscountable: false,
    }),
    custom: (priceSen: number): Line => ({ customDescription: "Engine bay clean", priceSen, tierDiscountable: false }),
  };

  // a Job with its Bay time today and agreed work, booked with a Deposit paid online
  let nextBay = 0;
  async function makeJob(
    opts: { customerId?: string; step?: Step; work?: Line[]; depositSen?: number; branch?: string } = {},
  ) {
    const customerId = opts.customerId ?? (await makeCustomer(pg.db, { name: "Ahmad Rizal" })).id;
    const vehicle = await makeVehicle(pg.db, customerId, { plate: "WXY 8812", make: "Honda", model: "Civic FE" });
    const range = `[${myt(`${TODAY} 06:00`)},${myt(`${TODAY} 07:30`)})`;
    const bayId = bays[nextBay++]!;
    const deposit = opts.depositSen ?? 10000;
    const branchId = opts.branch ?? ids.branch;
    const [booking] = await pg.db
      .insert(s.booking)
      .values({
        code: `B${uuid().slice(-8).toUpperCase()}`,
        branchId,
        bayId,
        timeRange: range,
        customerId,
        vehicleId: vehicle.id,
        kind: "service",
        status: "checked_in",
        sizeClass: "M",
        depositRequiredSen: deposit,
        depositOutcome: deposit ? "applied" : null,
        source: "online",
        createdByLoginId: staff.desk.id,
        qrTokenHash: Buffer.from(uuid()),
      })
      .returning();
    if (deposit) {
      await pg.db.insert(s.payment).values({
        bookingId: booking!.id,
        companyId: ids.detailing,
        branchId,
        kind: "deposit",
        channel: "online",
        method: "duitnow_qr",
        amountSen: deposit,
        status: "succeeded",
        paidAt: NOW,
        sourceKey: `test:deposit:${booking!.id}`,
      });
    }
    const [row] = await pg.db
      .insert(s.job)
      .values({
        code: `J${uuid().slice(-8).toUpperCase()}`,
        branchId,
        bayId,
        bookingId: booking!.id,
        customerId,
        vehicleId: vehicle.id,
        step: opts.step ?? "qc",
        sizeClass: "M",
        mileageKm: 42000,
        assignedDetailerId: staff.detailer.id,
        occupiedRange: range,
      })
      .returning();
    await pg.db.insert(s.bayClaim).values({ bayId, timeRange: range, jobId: row!.id });
    const work = opts.work ?? [lines.polish(), lines.coating()];
    const [version] = await pg.db
      .insert(s.agreedWork)
      .values({
        jobId: row!.id,
        version: 1,
        status: "agreed",
        totalSen: work.reduce((sum, l) => sum + l.priceSen, 0),
        approval: "price_down",
      })
      .returning();
    await pg.db
      .insert(s.agreedWorkLine)
      .values(work.map((l) => ({ ...l, agreedWorkId: version!.id, durationMin: 60 })));
    return row!;
  }

  async function afterPhoto(jobId: string) {
    const id = uuid();
    await pg.db.insert(s.photo).values({
      id,
      purpose: "job_after",
      ownerId: jobId,
      objectKey: `clean/${id}.webp`,
      width: 64,
      height: 64,
      uploadedByLoginId: staff.manager.id,
    });
    return id;
  }

  const jobRow = async (id: string) => (await pg.db.select().from(s.job).where(eq(s.job.id, id)))[0]!;
  const auditFor = async (targetId: string, action: string) =>
    (
      await pg.owner.query<{ action: string; actor_login_id: string; after: Record<string, unknown> }>(
        "SELECT action, actor_login_id, after FROM audit_log WHERE target_id = $1 AND action = $2 ORDER BY id",
        [targetId, action],
      )
    ).rows;

  let lotCount = 0;
  // Lots earned at the start of the year; the cached balance is what's available
  async function giveLots(customerId: string, specs: LotSpec[]) {
    const rows = await pg.db
      .insert(s.pointsLot)
      .values(
        specs.map((l) => ({
          customerId,
          companyId: l.company ?? ids.detailing,
          category: "job_payment" as const,
          amount: l.points,
          remaining: l.points,
          earnedAt: new Date(myt("2026-01-03 12:00")),
          availableAt: new Date(myt(l.status === "pending" ? "2026-12-19 12:00" : "2026-01-10 12:00")),
          expiresAt: new Date(myt(`${l.expires} 12:00`)),
          qualifying: true,
          status: l.status ?? "available",
          sourceKey: `test:lot:${uuid()}:${++lotCount}`,
        })),
      )
      .returning();
    const balance = specs.filter((l) => !l.status || l.status === "available").reduce((sum, l) => sum + l.points, 0);
    await pg.db.update(s.customer).set({ pointsBalance: balance }).where(eq(s.customer.id, customerId));
    return rows.map((r) => r.id);
  }

  let rewardId: string | undefined;
  async function giveVoucher(customerId: string, over: VoucherSpec) {
    rewardId ??= (
      await pg.db
        .insert(s.reward)
        .values({
          companyId: ids.detailing,
          name: { en: "RM20 off" },
          description: { en: "RM20 off detailing" },
          pointsCost: 400,
          voucherValueSen: 2000,
          active: true,
        })
        .returning()
    )[0]!.id;
    const welcome = over.kind === "welcome_ceramic";
    const [row] = await pg.db
      .insert(s.voucher)
      .values({
        customerId,
        companyId: ids.detailing,
        kind: "reward",
        rewardId: welcome ? null : rewardId,
        pointsSpent: welcome ? 0 : 400,
        tokenHash: Buffer.from(uuid()),
        expiresAt: new Date(myt("2027-03-01 12:00")),
        status: "active",
        ...over,
      })
      .returning();
    return row!;
  }

  // a Gold Customer with 3,460 spendable, Fine Polish M + Ceramic Coating M with a RM100 Deposit
  async function goldPolishAndCoating() {
    const m = await makeClubCustomer("en", "gold");
    const lots = await giveLots(m.customerId, [
      { points: 2460, expires: "2028-06-01" },
      { points: 1000, expires: "2028-01-15" },
    ]);
    const job = await makeJob({ customerId: m.customerId, step: "ready" });
    return { m, job, soonest: lots[1]!, later: lots[0]! };
  }

  // the Manager PIN for both Branch Managers, the Owner and the Manager who is a Customer too
  async function setManagerPins() {
    const pinHash = await hashPassword(PIN);
    for (const who of [staff.manager, staff.owner, staff.otherManager, ownManager]) {
      await pg.db.update(s.login).set({ pinHash }).where(eq(s.login.id, who.id));
    }
  }

  // holds a row lock from outside the app, so racing requests queue behind it
  async function lockedRace(id: string, calls: (() => Response | Promise<Response>)[], table = "job") {
    const holder = await pg.owner.connect();
    const waiting = async (count: number) => {
      for (let i = 0; i < 80; i++) {
        const { rows } = await pg.owner.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND state = 'active'",
        );
        if (rows[0]!.n >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    };
    try {
      await holder.query("BEGIN");
      await holder.query(`SELECT 1 FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
      const fired: (Response | Promise<Response>)[] = [];
      for (const call of calls) {
        fired.push(call());
        await waiting(fired.length);
      }
      await holder.query("COMMIT");
      return await Promise.all(fired);
    } finally {
      holder.release();
    }
  }

  // a Ready Fine Polish + Ceramic Coating, RM1,050 with RM100 already paid, settled at the counter and collected
  async function collectReadyJob(customerId: string) {
    const job = await makeJob({ customerId, step: "ready" });
    const bill = await t.get("admin", `/api/admin/jobs/${job.id}/bill`, { cookie: staff.desk.cookie });
    const due = (await json<{ bill: { amountDueSen: number } }>(bill)).bill.amountDueSen;
    const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
      cookie: staff.desk.cookie,
      body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: due }] },
    });
    expect(paid.status).toBe(201);
    const collected = await t.post("admin", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie });
    expect(collected.status).toBe(200);
    return job;
  }

  return {
    ids,
    bays,
    SERVICE,
    staff,
    ownManager,
    lines,
    makeClubCustomer,
    makeJob,
    collectReadyJob,
    afterPhoto,
    jobRow,
    auditFor,
    giveLots,
    giveVoucher,
    goldPolishAndCoating,
    setManagerPins,
    lockedRace,
  };
}
