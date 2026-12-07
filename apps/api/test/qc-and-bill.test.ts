import { and, eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeBranch, makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg);

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();
const TODAY = "2026-12-12";
const NOW = new Date(myt(`${TODAY} 08:00`));

type Language = (typeof s.customer.$inferInsert)["messageLanguage"];
type Step = (typeof s.job.$inferInsert)["step"];
type Who = { id: string; cookie: string };
type Member = { cookie: string; phone: string; customerId: string };

let detailingId: string;
let automotivesId: string;
let branchId: string;
let otherBranchId: string;
const bays: string[] = [];
const SERVICE = {} as Record<"polish" | "coating", string>;

const staff = {} as Record<"desk" | "manager" | "owner" | "otherManager" | "detailer" | "sales", Who>;
let ownManager: Who & { customerId: string };

beforeAll(async () => {
  const [detailing, automotives] = await pg.db
    .insert(s.company)
    .values([
      { code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" },
      { code: "wg_automotives", legalName: "Wheelersgate Automotives", displayName: "Wheelersgate Automotives" },
    ])
    .returning();
  detailingId = detailing!.id;
  automotivesId = automotives!.id;
  const service = (code: string, en: string, isAddon: boolean) => ({
    code,
    name: { en },
    bayType: "general" as const,
    pricing: "size_class" as const,
    isAddon,
    isWash: false,
    startsCareReminder: false,
    givesWarranty: false,
    bookableOnline: true,
    sort: 1,
  });
  const [polish, coating] = await pg.db
    .insert(s.service)
    .values([service("fine_polish", "Fine Polish", false), service("ceramic_coating", "Ceramic Coating", true)])
    .returning();
  SERVICE.polish = polish!.id;
  SERVICE.coating = coating!.id;

  const main = await makeBranch(pg.db, detailingId, 150);
  branchId = main.branch.id;
  bays.push(...main.bays.map((b) => b.id));
  otherBranchId = (await makeBranch(pg.db, detailingId)).branch.id;

  const signIn = async (...args: Parameters<typeof makeStaff>): Promise<Who> => {
    const row = await makeStaff(...args);
    return { id: row.id, cookie: await signInStaff(t, row.email!) };
  };
  staff.desk = await signIn(pg.db, "front_desk", branchId);
  staff.manager = await signIn(pg.db, "branch_manager", branchId);
  staff.owner = await signIn(pg.db, "owner", null);
  staff.otherManager = await signIn(pg.db, "branch_manager", otherBranchId);
  staff.detailer = await signIn(pg.db, "detailer", branchId);
  staff.sales = await signIn(pg.db, "sales", null);
  const own = await makeCustomer(pg.db);
  ownManager = {
    customerId: own.id,
    ...(await signIn(pg.db, "branch_manager", branchId, { customerId: own.id, phone: own.phone })),
  };
});

async function makeMember(language: Language = "en", tier: "silver" | "gold" = "silver"): Promise<Member> {
  const { cookie, me, phone } = await signInByOtp(t, pg.db);
  await pg.db.update(s.customer).set({ messageLanguage: language, tier }).where(eq(s.customer.id, me.customerId!));
  return { cookie, phone, customerId: me.customerId! };
}

type Line = Omit<typeof s.agreedWorkLine.$inferInsert, "agreedWorkId" | "durationMin">;
const POLISH: Line = { serviceId: "", priceSen: 52000, tierDiscountable: true };
const lines = {
  polish: () => ({ ...POLISH, serviceId: SERVICE.polish }),
  coating: () => ({ serviceId: SERVICE.coating, priceSen: 53000, tierDiscountable: true }),
  quoted: (priceSen: number) => ({ quotationLineId: uuid(), priceSen, tierDiscountable: false }),
  custom: (priceSen: number) => ({ customDescription: "Engine bay clean", priceSen, tierDiscountable: false }),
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
  const [booking] = await pg.db
    .insert(s.booking)
    .values({
      code: `B${uuid().slice(-8).toUpperCase()}`,
      branchId: opts.branch ?? branchId,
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
      companyId: detailingId,
      branchId: opts.branch ?? branchId,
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
      branchId: opts.branch ?? branchId,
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
  await pg.db.insert(s.agreedWorkLine).values(work.map((l) => ({ ...l, agreedWorkId: version!.id, durationMin: 60 })));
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

const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;
const jobRow = async (id: string) => (await pg.db.select().from(s.job).where(eq(s.job.id, id)))[0]!;
const auditFor = async (targetId: string, action: string) =>
  (
    await pg.owner.query<{ action: string; actor_login_id: string; after: Record<string, unknown> }>(
      "SELECT action, actor_login_id, after FROM audit_log WHERE target_id = $1 AND action = $2 ORDER BY id",
      [targetId, action],
    )
  ).rows;
const readyMessages = (customerId: string) =>
  pg.db
    .select()
    .from(s.devInboxMessage)
    .where(and(eq(s.devInboxMessage.toCustomerId, customerId), eq(s.devInboxMessage.event, "job.ready")));

const qc = (id: string, body: unknown, who: { cookie?: string | undefined } = staff.manager, site = "admin") =>
  t.post(site as "admin", `/api/admin/jobs/${id}/qc`, { cookie: who.cookie, body });

describe("QC", () => {
  it("passes a Job with after photos: it's Ready and the Customer is told in their message language", async () => {
    const m = await makeMember("ms");
    const job = await makeJob({ customerId: m.customerId });
    await afterPhoto(job.id);

    const res = await qc(job.id, { result: "pass", note: "Looks great" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: job.id, step: "ready" });
    expect((await jobRow(job.id)).step).toBe("ready");

    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events.map(({ kind, data, byLoginId }) => ({ kind, data, byLoginId }))).toEqual([
      { kind: "qc_pass", data: { note: "Looks great" }, byLoginId: staff.manager.id },
      { kind: "step", data: { step: "ready" }, byLoginId: staff.manager.id },
    ]);
    expect(await auditFor(job.id, "job.qc")).toEqual([
      {
        action: "job.qc",
        actor_login_id: staff.manager.id,
        after: { step: "ready", result: "pass", note: "Looks great" },
      },
    ]);

    const [message, ...more] = await readyMessages(m.customerId);
    expect(more).toEqual([]);
    expect(message).toMatchObject({ channel: "whatsapp", toAddress: m.phone, language: "ms" });
    expect(message!.body).toContain("sudah siap");
    expect(message!.body).toContain("Honda Civic FE (WXY 8812)");
    expect(message!.body).toContain(`https://club.wg.test/jobs/${job.id}`);
    const bell = await pg.db.select().from(s.notification).where(eq(s.notification.customerId, m.customerId));
    expect(bell).toEqual([expect.objectContaining({ event: "job.ready", params: { jobId: job.id, code: job.code } })]);
  });

  it("writes the Ready message in each language", async () => {
    const expected: [Language, string][] = [
      ["en", "is ready"],
      ["zh-CN", "完工"],
    ];
    for (const [language, text] of expected) {
      const m = await makeMember(language);
      const job = await makeJob({ customerId: m.customerId });
      await afterPhoto(job.id);
      expect((await qc(job.id, { result: "pass" })).status).toBe(200);
      const [message] = await readyMessages(m.customerId);
      expect(message).toMatchObject({ language });
      expect(message!.body).toContain(text);
    }
  });

  it("needs an after photo to pass", async () => {
    const job = await makeJob();
    const res = await qc(job.id, { result: "pass" });
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/after-photo-needed");
    expect((await jobRow(job.id)).step).toBe("qc");
    expect(await readyMessages(job.customerId)).toEqual([]);
  });

  it("sends a Job back to In Progress with a note and leaves the Bay alone", async () => {
    const job = await makeJob();
    const [before] = await pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.jobId, job.id));

    const res = await qc(job.id, { result: "send_back", note: "Swirls left on the bonnet" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: job.id, step: "in_progress" });
    const row = await jobRow(job.id);
    expect(row).toMatchObject({ step: "in_progress", assignedDetailerId: staff.detailer.id });
    expect(row.occupiedRange).toBe(job.occupiedRange);
    const [after] = await pg.db.select().from(s.bayClaim).where(eq(s.bayClaim.jobId, job.id));
    expect(after!.timeRange).toBe(before!.timeRange);

    const events = await pg.db.select().from(s.jobEvent).where(eq(s.jobEvent.jobId, job.id));
    expect(events.map(({ kind, data }) => ({ kind, data }))).toEqual([
      { kind: "qc_send_back", data: { note: "Swirls left on the bonnet" } },
      { kind: "step", data: { step: "in_progress" } },
    ]);
    expect(await auditFor(job.id, "job.qc")).toEqual([
      expect.objectContaining({
        after: { step: "in_progress", result: "send_back", note: "Swirls left on the bonnet" },
      }),
    ]);
    expect(await readyMessages(job.customerId)).toEqual([]);
  });

  it("frees the Bay at the actual time when a Job at QC still holds Bay time", async () => {
    const job = await makeJob();
    const later = `[${myt(`${TODAY} 07:00`)},${myt(`${TODAY} 12:00`)})`;
    await pg.db.update(s.job).set({ occupiedRange: later }).where(eq(s.job.id, job.id));
    await pg.db.update(s.bayClaim).set({ timeRange: later }).where(eq(s.bayClaim.jobId, job.id));
    await afterPhoto(job.id);

    expect((await qc(job.id, { result: "pass" })).status).toBe(200);
    const { rows } = await pg.owner.query<{ job_end: Date; claim_end: Date }>(
      `SELECT upper(j.occupied_range) AS job_end, upper(c.time_range) AS claim_end
       FROM job j JOIN bay_claim c ON c.job_id = j.id WHERE j.id = $1`,
      [job.id],
    );
    expect(rows[0]!.job_end.toISOString()).toBe(NOW.toISOString());
    expect(rows[0]!.claim_end.toISOString()).toBe(NOW.toISOString());
  });

  it("lets the Owner pass QC at any Branch", async () => {
    const job = await makeJob({ branch: otherBranchId });
    await afterPhoto(job.id);
    expect((await qc(job.id, { result: "pass" }, staff.owner)).status).toBe(200);
  });

  it("only acts on a Job at QC, refused the same way as other steps", async () => {
    const refused: [Step, string][] = [
      ["checked_in", "job-not-started"],
      ["in_progress", "job-not-started"],
      ["ready", "job-closed"],
      ["collected", "job-closed"],
      ["cancelled", "job-closed"],
    ];
    for (const [step, slug] of refused) {
      const job = await makeJob({ step });
      await afterPhoto(job.id);
      for (const body of [{ result: "pass" }, { result: "send_back", note: "Again" }]) {
        const res = await qc(job.id, body);
        expect(res.status, step).toBe(409);
        expect(await problemType(res)).toBe(`/problems/${slug}`);
      }
      expect((await jobRow(job.id)).step).toBe(step);
    }
  });

  it("passes once when two passes race", { timeout: 20_000 }, async () => {
    const job = await makeJob();
    await afterPhoto(job.id);
    const results = await lockedRace(job.id, [
      () => qc(job.id, { result: "pass" }),
      () => qc(job.id, { result: "pass" }),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 409]);
    expect(await problemType(results[1]!)).toBe("/problems/job-changed");
    expect(await readyMessages(job.customerId)).toHaveLength(1);
    expect(await auditFor(job.id, "job.qc")).toHaveLength(1);
  });

  it("refuses a Detailer, Front Desk, Sales, another Branch and the Manager's own Customer", async () => {
    const job = await makeJob();
    await afterPhoto(job.id);
    const own = await makeJob({ customerId: ownManager.customerId });
    await afterPhoto(own.id);
    const refused: [string, Who, string][] = [
      ["the assigned Detailer", staff.detailer, job.id],
      ["Front Desk", staff.desk, job.id],
      ["Sales", staff.sales, job.id],
      ["another Branch's Manager", staff.otherManager, job.id],
      ["a Manager whose own Customer it is", ownManager, own.id],
    ];
    for (const [who, actor, id] of refused) {
      const res = await qc(id, { result: "pass" }, actor);
      expect(res.status, who).toBe(403);
      expect(await problemType(res)).toBe("/problems/forbidden");
    }
    const m = await makeMember();
    expect((await qc(job.id, { result: "pass" }, staff.manager, "club")).status).toBe(403);
    expect((await qc(job.id, { result: "pass" }, m, "club")).status).toBe(403);
    expect((await qc(job.id, { result: "pass" }, {})).status).toBe(401);
    expect((await qc(job.id, { result: "pass" }, m)).status).toBe(401);
    for (const id of [job.id, own.id]) expect((await jobRow(id)).step).toBe("qc");
    expect(await readyMessages(job.customerId)).toEqual([]);
  });

  it("rejects invalid input against the contract", async () => {
    const job = await makeJob();
    await afterPhoto(job.id);
    const invalid = [
      await qc("not-a-uuid", { result: "pass" }),
      await qc(job.id, {}),
      await qc(job.id, { result: "maybe" }),
      await qc(job.id, { result: "send_back" }),
      await qc(job.id, { result: "send_back", note: "   " }),
      await qc(job.id, { result: "pass", note: "x".repeat(1001) }),
      await qc(job.id, { result: "pass", photoIds: [] }),
    ];
    for (const res of invalid) expect(res.status).toBe(400);
    expect((await qc(uuid(), { result: "pass" })).status).toBe(404);
    expect((await jobRow(job.id)).step).toBe("qc");
  });
});

type LotSpec = { points: number; expires: string; status?: "available" | "pending" | "frozen"; company?: string };
let lotCount = 0;
// Lots earned at the start of the year; the cached balance is what's available
async function giveLots(customerId: string, specs: LotSpec[]) {
  const rows = await pg.db
    .insert(s.pointsLot)
    .values(
      specs.map((l) => ({
        customerId,
        companyId: l.company ?? detailingId,
        category: "job_payment" as const,
        amount: l.points,
        remaining: l.points,
        earnedAt: new Date(myt("2026-01-03 12:00")),
        availableAt: new Date(myt(l.status === "pending" ? "2026-12-19 12:00" : "2026-01-10 12:00")),
        expiresAt: new Date(myt(`${l.expires} 12:00`)),
        qualifying: true,
        status: l.status ?? "available",
        sourceKey: `test:lot:${++lotCount}`,
      })),
    )
    .returning();
  const balance = specs.filter((l) => !l.status || l.status === "available").reduce((sum, l) => sum + l.points, 0);
  await pg.db.update(s.customer).set({ pointsBalance: balance }).where(eq(s.customer.id, customerId));
  return rows.map((r) => r.id);
}

let rewardId: string;
type VoucherSpec = Partial<typeof s.voucher.$inferInsert> & { covers: unknown };
async function giveVoucher(customerId: string, over: VoucherSpec) {
  rewardId ??= (
    await pg.db
      .insert(s.reward)
      .values({
        companyId: detailingId,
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
      companyId: detailingId,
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

type Bill = {
  lines: { serviceId: string | null; priceSen: number; tierDiscountable: boolean }[];
  vouchers: { id: string; valueSen: number; maxPoints: number }[];
  [key: string]: unknown;
};
const bill = (id: string, who: { cookie?: string | undefined }, site = "club") =>
  t.get(site as "club", `/api/club/jobs/${id}/bill`, { cookie: who.cookie });
const checkout = (id: string, body: unknown, who: { cookie?: string | undefined }, site = "club") =>
  t.post(site as "club", `/api/club/jobs/${id}/checkout`, { cookie: who.cookie, body });
const billOf = async (id: string, who: Member) => {
  const res = await bill(id, who);
  expect(res.status).toBe(200);
  return (await res.json()) as Bill;
};
const openCheckouts = (jobId: string) =>
  pg.db
    .select()
    .from(s.onlineCheckout)
    .where(and(eq(s.onlineCheckout.jobId, jobId), eq(s.onlineCheckout.status, "open")));
const holdLots = async (holdId: string) =>
  (await pg.db.select().from(s.pointsHoldLot).where(eq(s.pointsHoldLot.holdId, holdId))).map(({ lotId, points }) => ({
    lotId,
    points,
  }));

// a Gold Customer with 3,460 spendable, Fine Polish M + Ceramic Coating M with a RM100 Deposit
async function goldPolishAndCoating() {
  const m = await makeMember("en", "gold");
  const lots = await giveLots(m.customerId, [
    { points: 2460, expires: "2028-06-01" },
    { points: 1000, expires: "2028-01-15" },
  ]);
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  return { m, job, soonest: lots[1]!, later: lots[0]! };
}

describe("the bill", () => {
  it("comes to RM997.50 after the Gold discount, RM897.50 due after the Deposit", async () => {
    const { m, job } = await goldPolishAndCoating();
    const body = await billOf(job.id, m);
    expect(body.lines.map((l) => [l.serviceId, l.priceSen, l.tierDiscountable]).sort()).toEqual(
      [
        [SERVICE.polish, 52000, true],
        [SERVICE.coating, 53000, true],
      ].sort(),
    );
    expect(body).toMatchObject({
      jobId: job.id,
      jobCode: job.code,
      subtotalSen: 105000,
      tier: "gold",
      tierDiscountPct: 5,
      tierDiscountSen: 5250,
      afterDiscountSen: 99750,
      vouchers: [],
      voucherUsed: null,
      spendablePoints: 3460,
      pointsDebt: false,
      maxPoints: 3460,
      pointsSpent: 0,
      depositPaidSen: 10000,
      balancePaidSen: 0,
      amountDueSen: 89750,
    });
  });

  it("gives the Tier discount on catalogue Services only, not Quotation or custom lines", async () => {
    const m = await makeMember("en", "gold");
    const job = await makeJob({
      customerId: m.customerId,
      step: "ready",
      work: [lines.polish(), lines.quoted(780000), lines.custom(5000)],
      depositSen: 0,
    });
    expect(await billOf(job.id, m)).toMatchObject({
      subtotalSen: 837000,
      tierDiscountSen: 2600,
      afterDiscountSen: 834400,
      depositPaidSen: 0,
      amountDueSen: 834400,
    });
    const silver = await makeMember();
    const plain = await makeJob({ customerId: silver.customerId, step: "ready" });
    expect(await billOf(plain.id, silver)).toMatchObject({
      tierDiscountPct: 0,
      tierDiscountSen: 0,
      amountDueSen: 95000,
    });
  });

  it("lists only the Vouchers that can be used on this bill, with what each takes off", async () => {
    const { m, job } = await goldPolishAndCoating();
    const other = await makeMember();
    const value = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const coating = await giveVoucher(m.customerId, {
      kind: "welcome_ceramic",
      covers: { serviceId: SERVICE.coating },
      expiresAt: new Date(myt("2027-05-01 12:00")),
    });
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, expiresAt: new Date(myt("2026-12-01 12:00")) });
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, status: "used", usedOnJobId: uuid() });
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, status: "cancelled" });
    await giveVoucher(m.customerId, { covers: { valueSen: 50000 }, companyId: automotivesId });
    await giveVoucher(m.customerId, { kind: "welcome_ceramic", covers: { serviceId: uuid() } });
    await giveVoucher(other.customerId, { covers: { valueSen: 2000 } });

    const body = await billOf(job.id, m);
    expect(body.vouchers).toEqual([
      {
        id: value.id,
        kind: "reward",
        name: { en: "RM20 off" },
        covers: { valueSen: 2000 },
        expiresAt: myt("2027-03-01 12:00"),
        valueSen: 2000,
        maxPoints: 3460,
      },
      {
        id: coating.id,
        kind: "welcome_ceramic",
        name: null,
        covers: { serviceId: SERVICE.coating },
        expiresAt: myt("2027-05-01 12:00"),
        // the coating line after the Gold discount: RM530 - 5%
        valueSen: 50350,
        maxPoints: 3460,
      },
    ]);
  });

  it("is there only once the Job is Ready", async () => {
    const m = await makeMember();
    for (const step of ["in_progress", "qc", "collected"] as const) {
      const job = await makeJob({ customerId: m.customerId, step });
      const res = await bill(job.id, m);
      expect(res.status, step).toBe(409);
      expect(await problemType(res)).toBe("/problems/job-not-ready");
    }
  });
});

describe("choosing Points and a Voucher", () => {
  it("holds 2,000 Points from the soonest-expiring Lots and leaves RM797.50 to pay online", async () => {
    const { m, job, soonest, later } = await goldPolishAndCoating();
    const res = await checkout(job.id, { points: 2000 }, m);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string };
    const expiresAt = new Date(NOW.getTime() + 15 * 60_000).toISOString();
    expect(body).toEqual({
      id: expect.any(String),
      jobId: job.id,
      amountSen: 79750,
      status: "open",
      expiresAt,
      secondsLeft: 900,
      methods: ["duitnow_qr", "fpx", "card"],
      points: 2000,
      pointsValueSen: 10000,
      voucher: null,
    });

    const [row] = await openCheckouts(job.id);
    expect(row).toMatchObject({ id: body.id, purpose: "job_balance", amountSen: 79750, voucherId: null });
    const [hold] = await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.id, row!.pointsHoldId!));
    expect(hold).toMatchObject({ customerId: m.customerId, points: 2000, status: "held" });
    expect(hold!.expiresAt.toISOString()).toBe(expiresAt);
    expect((await holdLots(hold!.id)).sort((a, b) => b.points - a.points)).toEqual([
      { lotId: soonest, points: 1000 },
      { lotId: later, points: 1000 },
    ]);
    expect(await auditFor(body.id, "checkout.start")).toEqual([
      expect.objectContaining({
        actor_login_id: expect.any(String),
        after: expect.objectContaining({ jobId: job.id, amountSen: 79750, points: 2000, pointsHoldId: hold!.id }),
      }),
    ]);

    // a hold isn't a Spend: the balance and the Lots are as they were
    const [me] = await pg.db.select().from(s.customer).where(eq(s.customer.id, m.customerId));
    expect(me!.pointsBalance).toBe(3460);
    const lotRows = await pg.db.select().from(s.pointsLot).where(eq(s.pointsLot.customerId, m.customerId));
    expect(lotRows.map((l) => l.remaining).sort()).toEqual([1000, 2460]);
    // reopening the bill starts over, so its own hold still counts
    expect(await billOf(job.id, m)).toMatchObject({ spendablePoints: 3460, amountDueSen: 89750 });
  });

  it("takes Points only in steps of 20 from 100", async () => {
    const { m, job } = await goldPolishAndCoating();
    for (const points of [90, 110, 20, 99]) {
      const res = await checkout(job.id, { points }, m);
      expect(res.status, String(points)).toBe(422);
      expect(await problemType(res)).toBe("/problems/points-steps");
    }
    expect(await openCheckouts(job.id)).toEqual([]);
    for (const [points, amountSen] of [
      [0, 89750],
      [100, 89250],
      [120, 89150],
    ] as const) {
      const res = await checkout(job.id, { points }, m);
      expect(res.status, String(points)).toBe(201);
      expect(await res.json()).toMatchObject({ amountSen, points });
    }
  });

  it("starts over when the bill is reopened: the open checkout ends and its Points go back", async () => {
    const { m, job } = await goldPolishAndCoating();
    const first = (await (await checkout(job.id, { points: 2000 }, m)).json()) as { id: string };
    const second = await checkout(job.id, { points: 3460 }, m);
    expect(second.status).toBe(201);

    const all = await pg.db.select().from(s.onlineCheckout).where(eq(s.onlineCheckout.jobId, job.id));
    expect(all.map((r) => [r.id === first.id ? "first" : "second", r.status]).sort()).toEqual([
      ["first", "expired"],
      ["second", "open"],
    ]);
    const holds = await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.customerId, m.customerId));
    expect(holds.map((h) => [h.points, h.status]).sort()).toEqual([
      [2000, "released"],
      [3460, "held"],
    ]);
  });

  it("refuses spending in Points Debt", async () => {
    const { m, job } = await goldPolishAndCoating();
    await pg.db.update(s.customer).set({ pointsBalance: -50 }).where(eq(s.customer.id, m.customerId));
    expect(await billOf(job.id, m)).toMatchObject({ pointsDebt: true, maxPoints: 0 });
    const res = await checkout(job.id, { points: 200 }, m);
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/points-debt");
    expect((await checkout(job.id, { points: 0 }, m)).status).toBe(201);
  });

  it("counts only available Lots that aren't on hold elsewhere", async () => {
    const m = await makeMember("en", "gold");
    const [available] = await giveLots(m.customerId, [
      { points: 300, expires: "2027-06-01" },
      { points: 1000, expires: "2027-01-01", status: "pending" },
      { points: 1000, expires: "2027-01-01", status: "frozen" },
      { points: 1000, expires: "2026-12-01" },
    ]);
    const first = await makeJob({ customerId: m.customerId, step: "ready" });
    const second = await makeJob({ customerId: m.customerId, step: "ready" });
    expect(await billOf(first.id, m)).toMatchObject({ spendablePoints: 300, maxPoints: 300 });

    const tooMany = await checkout(first.id, { points: 320 }, m);
    expect(tooMany.status).toBe(422);
    expect(await problemType(tooMany)).toBe("/problems/not-enough-points");

    expect((await checkout(first.id, { points: 200 }, m)).status).toBe(201);
    expect(await billOf(second.id, m)).toMatchObject({ spendablePoints: 100, maxPoints: 100 });
    const held = await checkout(second.id, { points: 200 }, m);
    expect(held.status).toBe(422);
    expect(await problemType(held)).toBe("/problems/not-enough-points");

    // a hold that has run out is as good as released
    await pg.db
      .update(s.pointsHold)
      .set({ expiresAt: new Date(NOW.getTime() - 60_000) })
      .where(eq(s.pointsHold.customerId, m.customerId));
    const [row] = await openCheckouts(first.id);
    await pg.db
      .update(s.onlineCheckout)
      .set({ expiresAt: new Date(NOW.getTime() - 60_000) })
      .where(eq(s.onlineCheckout.id, row!.id));
    const res = await checkout(second.id, { points: 300 }, m);
    expect(res.status).toBe(201);
    const [hold] = await openCheckouts(second.id);
    expect(await holdLots(hold!.pointsHoldId!)).toEqual([{ lotId: available, points: 300 }]);
  });

  it("refuses Points worth more than what's left of the bill", async () => {
    const { m, job } = await goldPolishAndCoating();
    await giveLots(m.customerId, [{ points: 20000, expires: "2028-09-01" }]);
    // RM997.50 less the RM100 Deposit leaves RM897.50: 17,940 Points at most
    expect(await billOf(job.id, m)).toMatchObject({ spendablePoints: 23460, maxPoints: 17940 });
    const over = await checkout(job.id, { points: 17960 }, m);
    expect(over.status).toBe(422);
    expect(await problemType(over)).toBe("/problems/points-over-bill");
    const most = await checkout(job.id, { points: 17940 }, m);
    expect(most.status).toBe(201);
    expect(await most.json()).toMatchObject({ amountSen: 50 });
  });

  it("goes no further when Points and the Voucher cover everything", async () => {
    const m = await makeMember();
    await giveLots(m.customerId, [{ points: 2000, expires: "2028-01-01" }]);
    const job = await makeJob({ customerId: m.customerId, step: "ready", work: [lines.custom(12000)], depositSen: 0 });
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const res = await checkout(job.id, { points: 2000, voucherId: voucher.id }, m);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/fully-covered");
    expect(await openCheckouts(job.id)).toEqual([]);
    expect(await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.customerId, m.customerId))).toEqual([]);
  });

  it("takes one usable Voucher off the bill before the Points", async () => {
    const { m, job } = await goldPolishAndCoating();
    const voucher = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    const res = await checkout(job.id, { points: 2000, voucherId: voucher.id }, m);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ amountSen: 77750, voucher: { id: voucher.id, valueSen: 2000 } });
    const [row] = await openCheckouts(job.id);
    expect(row!.voucherId).toBe(voucher.id);
    // the Voucher stays active until the payment goes through
    const [still] = await pg.db.select().from(s.voucher).where(eq(s.voucher.id, voucher.id));
    expect(still!.status).toBe("active");

    // while it waits on this checkout, another Job can't have it
    const next = await makeJob({ customerId: m.customerId, step: "ready" });
    expect((await billOf(next.id, m)).vouchers).toEqual([]);
    const taken = await checkout(next.id, { points: 0, voucherId: voucher.id }, m);
    expect(taken.status).toBe(422);
    expect(await problemType(taken)).toBe("/problems/voucher-not-usable");
  });

  it("refuses a second Voucher on the same Job", async () => {
    const { m, job } = await goldPolishAndCoating();
    await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, status: "used", usedOnJobId: job.id });
    const another = await giveVoucher(m.customerId, { covers: { valueSen: 2000 } });
    expect(await billOf(job.id, m)).toMatchObject({ vouchers: [], voucherUsed: { valueSen: 2000 } });
    const res = await checkout(job.id, { points: 0, voucherId: another.id }, m);
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/voucher-already-used");
    expect(await openCheckouts(job.id)).toEqual([]);
  });

  it("refuses a Voucher that can't be used here", async () => {
    const { m, job } = await goldPolishAndCoating();
    const other = await makeMember();
    const vouchers = [
      await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, expiresAt: new Date(myt("2026-12-01 12:00")) }),
      await giveVoucher(m.customerId, { covers: { valueSen: 2000 }, companyId: automotivesId }),
      await giveVoucher(other.customerId, { covers: { valueSen: 2000 } }),
    ];
    for (const id of [...vouchers.map((v) => v.id), uuid()]) {
      const res = await checkout(job.id, { points: 0, voucherId: id }, m);
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/voucher-not-usable");
    }
    expect(await openCheckouts(job.id)).toEqual([]);
  });

  it("holds the same Points once when two Jobs check out at once", { timeout: 20_000 }, async () => {
    const m = await makeMember();
    await giveLots(m.customerId, [{ points: 200, expires: "2028-01-01" }]);
    const first = await makeJob({ customerId: m.customerId, step: "ready" });
    const second = await makeJob({ customerId: m.customerId, step: "ready" });
    const results = await lockedRace(
      m.customerId,
      [() => checkout(first.id, { points: 200 }, m), () => checkout(second.id, { points: 200 }, m)],
      "customer",
    );
    expect(results.map((r) => r.status)).toEqual([201, 422]);
    expect(await problemType(results[1]!)).toBe("/problems/not-enough-points");
    const holds = await pg.db.select().from(s.pointsHold).where(eq(s.pointsHold.customerId, m.customerId));
    expect(holds.map((h) => h.status)).toEqual(["held"]);
  });

  it("is refused for a Job that isn't Ready", async () => {
    const m = await makeMember();
    await giveLots(m.customerId, [{ points: 200, expires: "2028-01-01" }]);
    const job = await makeJob({ customerId: m.customerId, step: "qc" });
    const res = await checkout(job.id, { points: 0 }, m);
    expect(res.status).toBe(409);
    expect(await problemType(res)).toBe("/problems/job-not-ready");
  });
});

describe("who is refused the bill", () => {
  it("treats someone else's Job like a missing one", async () => {
    const { m, job } = await goldPolishAndCoating();
    const other = await makeMember();
    for (const id of [job.id, uuid()]) {
      for (const res of [await bill(id, other), await checkout(id, { points: 0 }, other)]) {
        expect(res.status).toBe(404);
        expect(await problemType(res)).toBe("/problems/not-found");
      }
    }
    expect(await openCheckouts(job.id)).toEqual([]);
    expect((await bill(job.id, m)).status).toBe(200);
  });

  it("refuses the admin site, staff and no session", async () => {
    const { m, job } = await goldPolishAndCoating();
    const own = await makeJob({ customerId: ownManager.customerId, step: "ready" });
    for (const call of [
      (id: string, who: { cookie?: string | undefined }, site?: string) => bill(id, who, site),
      (id: string, who: { cookie?: string | undefined }, site?: string) => checkout(id, { points: 0 }, who, site),
    ]) {
      expect((await call(job.id, m, "admin")).status).toBe(403);
      expect((await call(own.id, ownManager, "admin")).status).toBe(403);
      expect((await call(job.id, staff.manager, "admin")).status).toBe(403);
      expect((await call(job.id, staff.owner)).status).toBe(401);
      expect((await call(own.id, ownManager)).status).toBe(401);
      expect((await call(job.id, {})).status).toBe(401);
    }
    expect(await openCheckouts(job.id)).toEqual([]);
    expect(await openCheckouts(own.id)).toEqual([]);
  });

  it("rejects invalid input against the contract", async () => {
    const { m, job } = await goldPolishAndCoating();
    const invalid = [
      await bill("not-a-uuid", m),
      await checkout("not-a-uuid", { points: 0 }, m),
      await checkout(job.id, {}, m),
      await checkout(job.id, { points: -20 }, m),
      await checkout(job.id, { points: 100.5 }, m),
      await checkout(job.id, { points: "100" }, m),
      await checkout(job.id, { points: 100, voucherId: "nope" }, m),
      await checkout(job.id, { points: 100, voucherIds: [uuid(), uuid()] }, m),
      await checkout(job.id, { points: 100, amountSen: 1 }, m),
    ];
    for (const res of invalid) expect(res.status).toBe(400);
    expect(await openCheckouts(job.id)).toEqual([]);
  });
});

// holds the Job's row lock from outside the app, so racing requests queue behind it
async function lockedRace(id: string, calls: (() => Response | Promise<Response>)[], table = "job") {
  const holder = await pg.owner.connect();
  const waiting = async (count: number) => {
    for (let i = 0; i < 80; i++) {
      const { rows } = await pg.owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND state = 'active'",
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
