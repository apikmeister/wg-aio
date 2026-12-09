import { v7 as uuid } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dueJobs } from "../src/bootstrap.js";
import { createCacheRefresher } from "../src/cache.js";
import * as s from "../src/db/schema/index.js";
import { createDueRunner } from "../src/due/runner.js";
import { freshIp, json, makeStaff, MINUTE, overHttp, PASSWORD, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { makeVehicle } from "./fixtures.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

type Site = "root" | "club" | "admin";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const bucket = memoryStorage();
const t = gatedApp(pg, (d) => ({
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
  runDue: createDueRunner(pg.appPool, dueJobs({ ...d, storage: bucket.storage })),
}));
const { ids, bays, staff, ownManager, makeClubCustomer, makeJob } = billingWorld(pg, t);
const { runDue, pointsOf, tierOf } = overHttp(t);

const V1 = uuid();
const V1_BODY = { en: "Cancel 24 hours ahead for your Deposit back." };
const V1_RULE = { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: true };

beforeAll(async () => {
  await pg.db.insert(s.bookingTermsVersion).values({
    id: V1,
    version: 1,
    body: V1_BODY,
    cutoffHours: 24,
    depositRule: V1_RULE,
    publishedAt: new Date(myt("2026-06-01 09:00")),
  });
});

const read = async <T>(site: Site, path: string, who: Cookie = {}) => {
  const res = await t.get(site, path, { cookie: who.cookie });
  expect(res.status, path).toBe(200);
  return json<T>(res);
};

const reauth = async (who: Cookie) => {
  const res = await t.post("admin", "/api/admin/auth/reauth", {
    cookie: who.cookie,
    body: { password: PASSWORD },
    ip: freshIp(),
  });
  expect(res.status).toBe(204);
};

type AuditEntry = { action: string; actor: { id: string } | null; before: unknown; after: unknown };
const auditOf = async (action: string) =>
  (await read<{ entries: AuditEntry[] }>("admin", `/api/admin/audit?action=${action}`, staff.owner)).entries;

type TermsVersion = {
  id: string;
  version: number;
  body: Record<string, string>;
  cutoffHours: number;
  depositRule: typeof V1_RULE;
  publishedAt: string;
  inForce: boolean;
  bookings: number;
  customers: number;
};
const termsVersions = async () =>
  (await read<{ versions: TermsVersion[] }>("admin", "/api/admin/settings/booking-terms", staff.owner)).versions;

const publishTerms = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.post(site, "/api/admin/settings/booking-terms", { cookie: who.cookie, body });

const NEW_TERMS = {
  body: {
    en: "Cancel 48 hours ahead for your Deposit back.",
    ms: "Batalkan 48 jam lebih awal untuk deposit dipulangkan.",
    "zh-CN": "请提前 48 小时取消以退还订金。",
  },
  cutoffHours: 48,
  depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: false },
};

const latestVersion = async () => (await termsVersions())[0]!;

// published over whatever is latest, so a test needn't know what ran before it
async function published(change: Partial<typeof NEW_TERMS> = {}) {
  const { version } = await latestVersion();
  await reauth(staff.owner);
  const res = await publishTerms(staff.owner, { ...NEW_TERMS, ...change, replaces: version });
  expect(res.status).toBe(201);
  return json<TermsVersion>(res);
}

describe("Booking Terms versions", () => {
  it("lists every version, newest first, with how many Bookings and Customers accepted it", async () => {
    await clockAt("2026-12-12 08:00");
    const mine = await published({ cutoffHours: 36 });
    await bookedUnder(mine.id, await makeClubCustomer(), "2026-12-20 10:00");
    await bookedUnder(mine.id, await makeClubCustomer(), "2026-12-20 11:00");

    const versions = await termsVersions();
    expect(versions[0]).toEqual({
      id: mine.id,
      version: mine.version,
      body: NEW_TERMS.body,
      cutoffHours: 36,
      depositRule: NEW_TERMS.depositRule,
      publishedAt: "2026-12-12T08:00:00+08:00",
      inForce: true,
      bookings: 2,
      customers: 2,
    });
    expect(versions.at(-1)).toMatchObject({
      id: V1,
      version: 1,
      body: V1_BODY,
      cutoffHours: 24,
      depositRule: V1_RULE,
      publishedAt: "2026-06-01T09:00:00+08:00",
      inForce: false,
    });
  });

  it("lets the Owner publish a new version, in force at once, audited and refreshed on the public site", async () => {
    await clockAt("2026-12-12 08:00");
    const was = await latestVersion();
    const next = was.version + 1;
    await reauth(staff.owner);
    const since = web.calls.length;
    const res = await web.lookDuring(
      () => read<{ version: number }>("root", "/api/public/booking-terms"),
      () => publishTerms(staff.owner, { ...NEW_TERMS, replaces: was.version }),
    );
    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({
      id: expect.any(String),
      version: next,
      body: NEW_TERMS.body,
      cutoffHours: 48,
      depositRule: NEW_TERMS.depositRule,
      publishedAt: "2026-12-12T08:00:00+08:00",
      inForce: true,
      bookings: 0,
      customers: 0,
    });
    expect((await termsVersions()).slice(0, 2).map((v) => [v.version, v.inForce])).toEqual([
      [next, true],
      [was.version, false],
    ]);
    expect(await read("root", "/api/public/booking-terms")).toEqual({
      version: next,
      body: NEW_TERMS.body,
      publishedAt: "2026-12-12T00:00:00.000Z",
    });
    expect(web.calls.slice(since).map((c) => [c.body, (c.seen as { version: number }).version])).toEqual([
      [{ tags: ["booking-terms:en", "booking-terms:ms", "booking-terms:zh-CN"] }, next],
    ]);
    expect((await auditOf("settings.booking_terms"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { version: was.version, cutoffHours: was.cutoffHours, depositRule: was.depositRule, body: was.body },
      after: { version: next, cutoffHours: 48, depositRule: NEW_TERMS.depositRule, body: NEW_TERMS.body },
    });
  });

  it("needs the password re-entered in the last 5 minutes", async () => {
    const owner = await ownerSession();
    const { version } = await latestVersion();
    await nothingPublished(async () => {
      const res = await publishTerms(owner, { ...NEW_TERMS, replaces: version });
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/reauth-required");
      await reauth(owner);
      t.advance(6 * MINUTE);
      const stale = await publishTerms(owner, { ...NEW_TERMS, replaces: version });
      expect(stale.status).toBe(403);
      expect(await problemType(stale)).toBe("/problems/reauth-required");
    });
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const { version } = await latestVersion();
    await nothingPublished(async () => {
      await refusedToAllButOwner((who, site) => publishTerms(who, { ...NEW_TERMS, replaces: version }, site));
      await refusedToAllButOwner((who, site) =>
        t.get(site, "/api/admin/settings/booking-terms", { cookie: who.cookie }),
      );
    });
  });

  it("rejects Terms outside the contract", async () => {
    await reauth(staff.owner);
    const ok = { ...NEW_TERMS, replaces: (await latestVersion()).version };
    const bad: unknown[] = [
      { ...ok, body: { en: "Cancel 48 hours ahead." } },
      { ...ok, body: { ...ok.body, en: "   " } },
      { ...ok, body: { ...ok.body, en: "x".repeat(5001) } },
      { ...ok, body: { ...ok.body, fr: "Annulez 48 heures avant." } },
      { ...ok, cutoffHours: 0 },
      { ...ok, cutoffHours: 169 },
      { ...ok, cutoffHours: 24.5 },
      { ...ok, cutoffHours: "24" },
      { ...ok, depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true } },
      { ...ok, depositRule: { ...ok.depositRule, keepOnCancel: true } },
      { ...ok, depositRule: { ...ok.depositRule, keepOnNoShow: "yes" } },
      { ...ok, replaces: 0 },
      { ...ok, replaces: "2" },
      { ...ok, publishedAt: "2027-01-01T00:00:00+08:00" },
      { body: ok.body, cutoffHours: 48, depositRule: ok.depositRule },
    ];
    await nothingPublished(async () => {
      for (const body of bad) {
        const res = await publishTerms(staff.owner, body);
        expect(res.status, JSON.stringify(body).slice(0, 120)).toBe(400);
        expect(await problemType(res)).toBe("/problems/validation");
      }
    });
  });
});

describe("Bookings made under an older version", () => {
  it("cancel by the cut-off they accepted, while a Booking with no Terms yet goes by the new one", async () => {
    await clockAt("2026-12-12 08:00");
    await published({ cutoffHours: 48 });
    const m = await makeClubCustomer();
    const accepted = await bookedUnder(V1, m, "2026-12-13 20:00");
    const notYet = await bookedUnder(null, await makeClubCustomer(), "2026-12-13 20:00");

    expect(await read("club", `/api/club/bookings/${accepted}`, m)).toMatchObject({
      termsVersion: 1,
      cutoff: { at: "2026-12-12T12:00:00.000Z", hours: 24, passed: false },
      canCancel: true,
    });
    expect(await read("admin", `/api/admin/bookings/${notYet}`, staff.owner)).toMatchObject({
      termsVersion: null,
      cutoff: { at: "2026-12-11T12:00:00.000Z", hours: 48, passed: true },
    });

    const res = await t.post("club", `/api/club/bookings/${accepted}/cancel`, { cookie: m.cookie });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ status: "cancelled", termsVersion: 1, deposit: { outcome: "refunded" } });
  });

  it("keep the Deposit on a no-show if the version they accepted says so", { timeout: 30_000 }, async () => {
    await clockAt("2026-12-12 08:00");
    await published({ depositRule: { refundBeforeCutoff: true, keepInsideCutoff: true, keepOnNoShow: false } });
    const accepted = await bookedUnder(V1, await makeClubCustomer(), "2026-12-12 06:00");
    const notYet = await bookedUnder(null, await makeClubCustomer(), "2026-12-12 06:00");
    expect((await runDue()).status).toBe(200);

    const outcome = async (id: string) =>
      (await read<{ status: string; deposit: { outcome: string } }>("admin", `/api/admin/bookings/${id}`, staff.owner))
        .deposit.outcome;
    expect(await outcome(accepted)).toBe("kept");
    expect(await outcome(notYet)).toBe("refunded");
  });
});

describe("publishing over a version that's no longer the latest", () => {
  it("lets only one of two Owners' tabs publish from the same version", async () => {
    const { version } = await latestVersion();
    await reauth(staff.owner);
    const tab = (cutoffHours: number) => publishTerms(staff.owner, { ...NEW_TERMS, replaces: version, cutoffHours });
    const results = await Promise.all([tab(36), tab(72)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 422]);
    const lost = results.find((r) => r.status === 422)!;
    expect(await problemType(lost)).toBe("/problems/conflict");
    expect((await termsVersions()).slice(0, 2).map((v) => v.version)).toEqual([version + 1, version]);

    const stale = await publishTerms(staff.owner, { ...NEW_TERMS, replaces: version });
    expect(stale.status).toBe(422);
    expect((await latestVersion()).version).toBe(version + 1);
  });
});

type Club = typeof CLUB_NOW;

// what the WG Club runs on before the Owner changes anything
const CLUB_NOW = {
  earn: { detailingPointsPerRm: 1, carRmPerPoint: 100 },
  tiers: {
    silver: { threshold: 0, discountPct: 0, multiplier: 1 },
    gold: { threshold: 3000, discountPct: 5, multiplier: 1.25 },
    platinum: { threshold: 10000, discountPct: 10, multiplier: 1.5 },
    black: { threshold: 30000, discountPct: 15, multiplier: 2 },
  },
  pendingDays: { job: 7, car: 14 },
  expiryMonths: 24,
  deposits: { bookingFixedSen: 10000, bookingMinSen: 30000, quotationPct: 30 },
  carDiscountCapSen: 200000,
  referralPoints: 300,
  vouchers: { months: 6, cancelledReturnDays: 90 },
};

const CLUB_NEXT: Club = {
  ...CLUB_NOW,
  earn: { ...CLUB_NOW.earn, detailingPointsPerRm: 2 },
  tiers: { ...CLUB_NOW.tiers, gold: { threshold: 4000, discountPct: 5, multiplier: 1.25 } },
  pendingDays: { ...CLUB_NOW.pendingDays, job: 10 },
  referralPoints: 500,
};

const clubNumbers = () => read<Club>("admin", "/api/admin/settings/club", staff.owner);
const putClub = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/club", { cookie: who.cookie, body });

const collect = (id: string) => t.post("admin", `/api/admin/jobs/${id}/collect`, { cookie: staff.desk.cookie });

// a Ready Fine Polish + Ceramic Coating, RM1,050 with RM100 already paid, the rest at the counter, then collected
async function collectedJob(m: ClubCustomer) {
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  const bill = await read<{ bill: { amountDueSen: number } }>("admin", `/api/admin/jobs/${job.id}/bill`, staff.desk);
  const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: bill.bill.amountDueSen }] },
  });
  expect(paid.status).toBe(201);
  expect((await collect(job.id)).status).toBe(200);
}

// no way to sign up with a Referral code yet
async function referred(referrer: ClubCustomer, newcomer: ClubCustomer) {
  await pg.db.insert(s.referral).values({
    referrerCustomerId: referrer.customerId,
    newCustomerId: newcomer.customerId,
    capturedVia: "code_at_signup",
    status: "waiting_first_job",
  });
}

describe("WG Club numbers", () => {
  it("shows the Owner the numbers in use", async () => {
    await clubAtDefaults();
    expect(await clubNumbers()).toEqual(CLUB_NOW);
  });

  it(
    "leave the Points already earned as they were, and apply only to what's earned next",
    { timeout: 30_000 },
    async () => {
      await clockAt("2026-12-12 08:00");
      await clubAtDefaults();
      const friend = await makeClubCustomer();
      const newcomer = await makeClubCustomer();
      await referred(friend, newcomer);
      await collectedJob(newcomer);
      const earned = { newcomer: await pointsOf(newcomer), friend: await pointsOf(friend) };
      expect(earned.newcomer.pending).toEqual([{ points: 1350, availableAt: myt("2026-12-19 08:00") }]);
      expect(earned.friend.pending).toEqual([{ points: 300, availableAt: myt("2026-12-19 08:00") }]);

      await reauth(staff.owner);
      const since = web.calls.length;
      const res = await putClub(staff.owner, CLUB_NEXT);
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual(CLUB_NEXT);
      expect(await clubNumbers()).toEqual(CLUB_NEXT);
      expect(web.calls.slice(since)).toEqual([]);

      expect(await pointsOf(newcomer)).toEqual(earned.newcomer);
      expect(await pointsOf(friend)).toEqual(earned.friend);

      // 2 Points a ringgit on RM1,050, Pending for 10 days; and a new Referral pays 500 each
      const second = await makeClubCustomer();
      await referred(friend, second);
      await collectedJob(newcomer);
      await collectedJob(second);
      expect((await pointsOf(newcomer)).pending).toEqual([
        { points: 1350, availableAt: myt("2026-12-19 08:00") },
        { points: 2100, availableAt: myt("2026-12-22 08:00") },
      ]);
      expect((await pointsOf(second)).pending).toEqual([{ points: 2600, availableAt: myt("2026-12-22 08:00") }]);
      expect((await pointsOf(friend)).pending).toEqual([
        { points: 300, availableAt: myt("2026-12-19 08:00") },
        { points: 500, availableAt: myt("2026-12-22 08:00") },
      ]);
      const tiers = (await tierOf(friend)).tiers;
      expect(tiers.find((x) => x.tier === "gold")).toEqual({
        tier: "gold",
        threshold: 4000,
        discountPct: 5,
        multiplier: 1.25,
      });
    },
  );

  it("audits only the numbers that changed, before and after, and nothing when none did", async () => {
    await clubAtDefaults();
    await reauth(staff.owner);
    expect((await putClub(staff.owner, CLUB_NEXT)).status).toBe(200);
    expect((await auditOf("settings.club"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: {
        "earn.detailing_points_per_rm": 1,
        "tier.gold.threshold": 3000,
        "lock.job_days": 7,
        "referral.points": 300,
      },
      after: {
        "earn.detailing_points_per_rm": 2,
        "tier.gold.threshold": 4000,
        "lock.job_days": 10,
        "referral.points": 500,
      },
    });
    const audited = (await auditOf("settings.club")).length;
    expect((await putClub(staff.owner, CLUB_NEXT)).status).toBe(200);
    expect(await auditOf("settings.club")).toHaveLength(audited);
  });

  it("needs the password re-entered in the last 5 minutes", async () => {
    await clubAtDefaults();
    const owner = await ownerSession();
    const res = await putClub(owner, CLUB_NEXT);
    expect(res.status).toBe(403);
    expect(await problemType(res)).toBe("/problems/reauth-required");
    await reauth(owner);
    t.advance(6 * MINUTE);
    const stale = await putClub(owner, CLUB_NEXT);
    expect(stale.status).toBe(403);
    expect(await problemType(stale)).toBe("/problems/reauth-required");
    expect(await clubNumbers()).toEqual(CLUB_NOW);
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    await clubAtDefaults();
    await refusedToAllButOwner((who, site) => putClub(who, CLUB_NEXT, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/club", { cookie: who.cookie }));
    expect(await clubNumbers()).toEqual(CLUB_NOW);
  });

  it("rejects numbers outside the contract", async () => {
    await clubAtDefaults();
    await reauth(staff.owner);
    const n = CLUB_NOW;
    const tiers = (change: Partial<Club["tiers"]>) => ({ ...n, tiers: { ...n.tiers, ...change } });
    const bad: unknown[] = [
      { ...n, earn: { ...n.earn, detailingPointsPerRm: 0 } },
      { ...n, earn: { ...n.earn, carRmPerPoint: 99.5 } },
      tiers({ silver: { threshold: 100, discountPct: 0, multiplier: 1 } }),
      tiers({ gold: { threshold: 10000, discountPct: 5, multiplier: 1.25 } }),
      tiers({ platinum: { threshold: 10000, discountPct: 4, multiplier: 1.5 } }),
      tiers({ black: { threshold: 30000, discountPct: 15, multiplier: 1.4 } }),
      tiers({ gold: { threshold: 3000, discountPct: 5, multiplier: 1.255 } }),
      tiers({ gold: { threshold: 3000, discountPct: 101, multiplier: 1.25 } }),
      { ...n, tiers: { silver: n.tiers.silver, gold: n.tiers.gold, platinum: n.tiers.platinum } },
      { ...n, pendingDays: { ...n.pendingDays, job: 0 } },
      { ...n, pendingDays: { ...n.pendingDays, car: "14" } },
      { ...n, expiryMonths: -1 },
      { ...n, deposits: { ...n.deposits, quotationPct: 130 } },
      { ...n, deposits: { ...n.deposits, bookingFixedSen: 100.5 } },
      { ...n, carDiscountCapSen: 200050 },
      { ...n, referralPoints: null },
      { ...n, vouchers: { ...n.vouchers, months: 0 } },
      { ...n, spend: { step: 20 } },
      { ...n, expiryMonths: undefined },
    ];
    for (const body of bad) {
      const res = await putClub(staff.owner, body);
      expect(res.status, JSON.stringify(body).slice(0, 200)).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    expect(await clubNumbers()).toEqual(CLUB_NOW);
  });
});

// a Booking the Customer made online under these Terms, with its RM100 Deposit paid
let booked = 0;
async function bookedUnder(terms: string | null, m: ClubCustomer, start: string) {
  const vehicle = await makeVehicle(pg.db, m.customerId);
  const from = new Date(myt(start));
  const [row] = await pg.db
    .insert(s.booking)
    .values({
      code: `B${uuid().slice(-8).toUpperCase()}`,
      branchId: ids.branch,
      bayId: bays.at(-1 - booked++)!,
      timeRange: `[${from.toISOString()},${new Date(from.getTime() + 60 * MINUTE).toISOString()})`,
      customerId: m.customerId,
      vehicleId: vehicle.id,
      kind: "service",
      status: "confirmed",
      sizeClass: "M",
      termsVersionId: terms,
      depositRequiredSen: 10000,
      source: terms ? "online" : "staff",
      createdByLoginId: staff.desk.id,
      qrTokenHash: Buffer.from(uuid()),
    })
    .returning();
  await pg.db.insert(s.payment).values({
    bookingId: row!.id,
    companyId: ids.detailing,
    branchId: ids.branch,
    kind: "deposit",
    channel: "online",
    method: "fpx",
    amountSen: 10000,
    status: "succeeded",
    paidAt: new Date(myt("2026-12-10 12:00")),
    sourceKey: `test:deposit:${row!.id}`,
  });
  if (terms) {
    await pg.db.insert(s.termsAcceptance).values({
      customerId: m.customerId,
      termsVersionId: terms,
      acceptedAt: new Date(myt("2026-12-10 12:00")),
      channel: "online",
    });
  }
  return row!.id;
}

// the Demo Clock reads this MYT time, however far the test app's real time has moved
async function clockAt(local: string) {
  const clockOffsetMs = new Date(myt(local)).getTime() - t.now().getTime();
  await pg.db
    .insert(s.demoState)
    .values({ id: 1, clockOffsetMs })
    .onConflictDoUpdate({ target: s.demoState.id, set: { clockOffsetMs } });
}

// nothing saved, so every WG Club number is its default
const clubAtDefaults = () => pg.db.delete(s.setting);

async function ownerSession() {
  const row = await makeStaff(pg.db, "owner", null);
  return { id: row.id, cookie: await signInStaff(t, row.email!) };
}

async function nothingPublished(attempt: () => Promise<void>) {
  const before = await termsVersions();
  const since = web.calls.length;
  await attempt();
  expect(await termsVersions()).toEqual(before);
  expect(web.calls.slice(since)).toEqual([]);
}

// every other role, even one who's a Customer too, the other sites, no session and a Member's
async function refusedToAllButOwner(call: (who: Cookie, site: Site) => Response | Promise<Response>) {
  const others = { manager: staff.manager, desk: staff.desk, sales: staff.sales, detailer: staff.detailer, ownManager };
  for (const [name, who] of Object.entries(others)) {
    await reauth(who);
    const res = await call(who, "admin");
    expect(res.status, name).toBe(403);
    expect(await problemType(res), name).toBe("/problems/forbidden");
  }
  await reauth(staff.owner);
  for (const site of ["root", "club"] as const) expect((await call(staff.owner, site)).status, site).toBe(403);
  expect((await call({}, "admin")).status).toBe(401);
  const member = await makeClubCustomer();
  expect((await call(member, "admin")).status).toBe(401);
  expect((await call(member, "club")).status).toBe(403);
}
