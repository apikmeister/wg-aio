import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCacheRefresher } from "../src/cache.js";
import * as s from "../src/db/schema/index.js";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { BRANCHES, serviceId } from "../src/demo/seed/catalogue.js";
import { makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { problemType } from "./billing.js";
import type { ClubCustomer, Who } from "./billing.js";
import { useDb } from "./db.js";
import { DEMO, gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { makeCustomer } from "./fixtures.js";
import { memoryStorage } from "./memory-storage.js";
import { settingsHelpers } from "./settings-support.js";
import type { Site } from "./settings-support.js";
import { config } from "./support.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
let resetService: DemoReset;
const t = gatedApp(pg, () => ({
  demoReset: (ctx) => resetService(ctx),
  storage: memoryStorage().storage,
  cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }),
}));

const CHERAS = BRANCHES.chr.id;
const TODAY = "2026-12-12";
const KD = BRANCHES.kd.id;

const staff = {} as Record<"owner" | "manager" | "otherManager" | "desk" | "detailer" | "sales", Who>;
const ownManager = {} as Who;
const makeClubCustomer = async (): Promise<ClubCustomer> => {
  const { cookie, me, phone } = await signInByOtp(t, pg.db);
  return { cookie, phone, customerId: me.customerId! };
};
const { read, reauth, auditOf, refusedTo, refusedOffSite } = settingsHelpers(t, {
  staff,
  ownManager,
  makeClubCustomer,
});

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  const res = await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" } });
  expect(res.status).toBe(200);

  const signIn = async (...args: Parameters<typeof makeStaff>): Promise<Who> => {
    const row = await makeStaff(...args);
    return { id: row.id, cookie: await signInStaff(t, row.email!) };
  };
  staff.owner = await signIn(pg.db, "owner", null);
  staff.manager = await signIn(pg.db, "branch_manager", CHERAS);
  staff.otherManager = await signIn(pg.db, "branch_manager", KD);
  staff.desk = await signIn(pg.db, "front_desk", CHERAS);
  staff.detailer = await signIn(pg.db, "detailer", CHERAS);
  staff.sales = await signIn(pg.db, "sales", null);
  const own = await makeCustomer(pg.db);
  Object.assign(ownManager, await signIn(pg.db, "branch_manager", CHERAS, { customerId: own.id, phone: own.phone }));
}, 180_000);

type Reason = { en: string; ms?: string; "zh-CN"?: string };
type ClosedDate = {
  id: string;
  date: string;
  kind: "public_holiday" | "branch";
  branch: { id: string; code: string } | null;
  reason: Reason;
  editable: boolean;
};

const closedDates = async (who: Cookie = staff.owner) =>
  (await read<{ closedDates: ClosedDate[] }>("admin", "/api/admin/settings/closed-dates", who)).closedDates;
const holidaysNow = async () =>
  (await closedDates())
    .filter((d) => d.kind === "public_holiday")
    .map((d) => ({
      date: d.date,
      branchId: d.branch?.id ?? null,
      reason: d.reason,
    }));
const putHolidays = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/closed-dates/holidays", { cookie: who.cookie, body });
const putBranchDates = (who: Cookie, branchId: string, body: unknown, site: Site = "admin") =>
  t.put(site, `/api/admin/settings/closed-dates/branches/${branchId}`, { cookie: who.cookie, body });
const branchDatesOf = async (branchId: string) =>
  (await closedDates()).filter((d) => d.kind === "branch" && d.branch?.id === branchId).map((d) => d.date);

const refreshed = (since: number) => web.calls.slice(since).map((c) => c.body);
const CLOSED_TAGS = [{ tags: ["closed-dates:en", "closed-dates:ms", "closed-dates:zh-CN"] }];

describe("the seeded public holidays", () => {
  it("lists the 2026 and 2027 Malaysian holidays, national ones closing every Branch", async () => {
    const holidays = (await closedDates()).filter((d) => d.kind === "public_holiday");
    expect(holidays).toHaveLength(42);
    expect(holidays[0]).toMatchObject({ date: "2026-01-01", branch: null, reason: { en: "New Year's Day" } });
    expect(holidays.at(-1)).toMatchObject({ date: "2027-12-25", branch: null, reason: { en: "Christmas Day" } });
    expect(holidays.every((d) => d.date >= "2026-01-01" && d.date <= "2027-12-31")).toBe(true);
    // the Demo Clock reads 12 Dec 2026, and days gone by are fixed
    expect(holidays.every((d) => d.editable === d.date >= TODAY)).toBe(true);
    // state holidays close only the Branches in that state
    expect(holidays.filter((d) => d.date === "2026-12-11").map((d) => d.branch?.code)).toEqual(["kd"]);
    expect(holidays.filter((d) => d.date === "2027-02-01").map((d) => d.branch?.code)).toEqual(["chr", "okr"]);
  });

  it("lets the Owner reword one and add another, audited and refreshed on the public site", async () => {
    const was = await holidaysNow();
    const christmas = was.find((h) => h.date === "2026-12-25" && !h.branchId)!;
    const eve = { date: "2026-12-24", branchId: null, reason: { en: "Christmas Eve", ms: "Malam Krismas" } };
    const reworded = { ...christmas, reason: { en: "Christmas Day (Hari Krismas)" } };
    const since = web.calls.length;
    const res = await putHolidays(staff.owner, {
      holidays: [...was.map((h) => (h === christmas ? reworded : h)), eve],
    });
    expect(res.status).toBe(200);
    expect(refreshed(since)).toEqual(CLOSED_TAGS);
    const now = await holidaysNow();
    expect(now).toHaveLength(was.length + 1);
    expect(now).toContainEqual(eve);
    expect(now).toContainEqual(reworded);
    expect((await auditOf("settings.public_holidays"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { dates: [christmas] },
      after: { dates: [eve, reworded] },
    });
  });

  it("lets the Owner drop one, leaving every Branch's own closed dates alone", async () => {
    await putBranchDates(staff.owner, KD, { dates: [{ date: "2027-01-04", reason: { en: "Stock take" } }] });
    const was = await holidaysNow();
    const res = await putHolidays(staff.owner, { holidays: was.filter((h) => h.date !== "2026-12-24") });
    expect(res.status).toBe(200);
    expect((await holidaysNow()).map((h) => h.date)).not.toContain("2026-12-24");
    expect(await branchDatesOf(KD)).toEqual(["2027-01-04"]);
  });

  it("won't add a state holiday on a day the Branch has already closed itself", async () => {
    await putBranchDates(staff.owner, KD, { dates: [{ date: "2027-01-05", reason: { en: "Stock take" } }] });
    const was = await holidaysNow();
    const res = await putHolidays(staff.owner, {
      holidays: [...was, { date: "2027-01-05", branchId: KD, reason: { en: "State holiday" } }],
    });
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/already-closed");
    expect(await holidaysNow()).toEqual(was);
  });
});

type Availability = { hours: unknown; starts: { start: string }[] };
const washStarts = async (date: string) =>
  read<Availability>(
    "admin",
    `/api/admin/booking/availability?branchId=${CHERAS}&sizeClass=M&date=${date}&serviceIds=${serviceId("premium_car_wash")}`,
    staff.owner,
  );

describe("a Branch's own closed dates", () => {
  it("close the day to Bookings once the Branch Manager adds one, and open it again once removed", async () => {
    const open = await washStarts("2026-12-22");
    expect(open.starts.length).toBeGreaterThan(0);

    const since = web.calls.length;
    const res = await putBranchDates(staff.manager, CHERAS, {
      dates: [{ date: "2026-12-22", reason: { en: "Staff training" } }],
    });
    expect(res.status).toBe(200);
    expect(refreshed(since)).toEqual(CLOSED_TAGS);
    expect(await washStarts("2026-12-22")).toMatchObject({ hours: null, starts: [] });
    expect(await washStarts("2026-12-23")).toMatchObject({ starts: expect.arrayContaining([expect.anything()]) });

    expect((await putBranchDates(staff.manager, CHERAS, { dates: [] })).status).toBe(200);
    expect((await washStarts("2026-12-22")).starts).toEqual(open.starts);
  });

  it("are read back and audited for the Branch, where its Manager can see them", async () => {
    const res = await putBranchDates(staff.manager, CHERAS, {
      dates: [{ date: "2027-01-12", reason: { en: "Flooded car park" } }],
    });
    expect(res.status).toBe(200);
    expect(await branchDatesOf(CHERAS)).toEqual(["2027-01-12"]);
    const [entry] = await auditOf("settings.closed_dates", staff.manager);
    expect(entry).toMatchObject({
      actor: { id: staff.manager.id },
      before: { dates: [] },
      after: { dates: [{ branchId: CHERAS, date: "2027-01-12", reason: { en: "Flooded car park" } }] },
    });
    await putBranchDates(staff.manager, CHERAS, { dates: [] });
  });

  it("show a Branch Manager the holidays that close their Branch, which they can't edit", async () => {
    await putBranchDates(staff.owner, CHERAS, { dates: [{ date: "2027-01-13", reason: { en: "Repainting" } }] });
    const seen = await closedDates(staff.manager);
    expect(seen.filter((d) => d.editable).map((d) => d.date)).toEqual(["2027-01-13"]);
    expect(seen.some((d) => d.branch?.id === KD)).toBe(false);
    expect(seen.filter((d) => d.date === "2027-02-01").map((d) => d.branch?.code)).toEqual(["chr"]);
    expect(seen.find((d) => d.date === "2026-12-25")).toMatchObject({ kind: "public_holiday", editable: false });
    await putBranchDates(staff.owner, CHERAS, { dates: [] });
  });

  it("can't touch a holiday that closes the Branch, even from the Branch's own list", async () => {
    const was = await holidaysNow();
    // the Sultan of Selangor's Birthday closes Kota Damansara as a state holiday
    const res = await putBranchDates(staff.otherManager, KD, {
      dates: [{ date: "2027-12-11", reason: { en: "Closed" } }],
    });
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/already-closed");
    expect((await putBranchDates(staff.otherManager, KD, { dates: [] })).status).toBe(200);
    expect(await holidaysNow()).toEqual(was);
  });

  it("refuses a Branch that isn't there", async () => {
    const res = await putBranchDates(staff.owner, "019b0000-0000-7000-8000-000000000000", { dates: [] });
    expect(res.status).toBe(404);
  });
});

describe("who may change closed dates", () => {
  it("keeps the public holidays the Owner's alone, on the admin site", { timeout: 60_000 }, async () => {
    const was = await holidaysNow();
    const call = (who: Cookie, site: Site) => putHolidays(who, { holidays: was.slice(1) }, site);
    const { manager, otherManager, desk, detailer, sales } = staff;
    await refusedTo(call, { manager, otherManager, desk, detailer, sales, ownManager });
    await reauth(staff.owner);
    await refusedOffSite(call, staff.owner);
    expect(await holidaysNow()).toEqual(was);
  });

  it("lets only the Owner and that Branch's Managers change a Branch's dates", { timeout: 60_000 }, async () => {
    const body = { dates: [{ date: "2027-01-19", reason: { en: "Closed" } }] };
    const call = (who: Cookie, site: Site) => putBranchDates(who, CHERAS, body, site);
    const { otherManager, desk, detailer, sales } = staff;
    await refusedTo(call, { otherManager, desk, detailer, sales });
    await refusedOffSite(call, staff.manager);
    expect(await branchDatesOf(CHERAS)).toEqual([]);

    // closed dates belong to no Customer, so a Manager who's also one is judged by role
    for (const who of [ownManager, staff.manager, staff.owner]) {
      expect((await call(who, "admin")).status).toBe(200);
      expect((await putBranchDates(who, CHERAS, { dates: [] })).status).toBe(200);
    }
  });

  it("shows the list only to the Owner and Branch Managers, on the admin site", { timeout: 60_000 }, async () => {
    const call = (who: Cookie, site: Site) => t.get(site, "/api/admin/settings/closed-dates", { cookie: who.cookie });
    const { desk, detailer, sales } = staff;
    await refusedTo(call, { desk, detailer, sales });
    await refusedOffSite(call, staff.owner);
    for (const who of [staff.owner, staff.manager, staff.otherManager, ownManager]) {
      expect((await call(who, "admin")).status).toBe(200);
    }
  });
});

describe("closed dates outside the contract", () => {
  it("are rejected", async () => {
    const reason = { en: "Closed" };
    const was = await holidaysNow();
    const badHolidays: unknown[] = [
      { holidays: [{ date: "2026-13-01", branchId: null, reason }] },
      { holidays: [{ date: "2026-12-25", reason }] },
      { holidays: [{ date: "2026-12-25", branchId: "kd", reason }] },
      { holidays: [{ date: "2026-12-25", branchId: null, reason: { ms: "Tutup" } }] },
      {
        holidays: [
          { date: "2026-12-25", branchId: null, reason },
          { date: "2026-12-25", branchId: null, reason },
        ],
      },
      { holidays: [{ date: "2026-12-25", branchId: null, reason, kind: "branch" }] },
      {},
    ];
    const badDates: unknown[] = [
      { dates: [{ date: "22/12/2026", reason }] },
      { dates: [{ date: "2026-12-22", reason: { en: "" } }] },
      { dates: [{ date: "2026-12-22", reason: { en: "x".repeat(201) } }] },
      {
        dates: [
          { date: "2026-12-22", reason },
          { date: "2026-12-22", reason },
        ],
      },
      { dates: [{ date: "2026-12-22", reason, branchId: KD }] },
      { dates: [{ date: "2026-12-22", reason, kind: "public_holiday" }] },
    ];
    const cases = [
      ...badHolidays.map((body) => () => putHolidays(staff.owner, body)),
      ...badDates.map((body) => () => putBranchDates(staff.owner, CHERAS, body)),
      () => putBranchDates(staff.owner, "chr", { dates: [] }),
    ];
    for (const [i, call] of cases.entries()) {
      const res = await call();
      expect(res.status, String(i)).toBe(400);
      expect(await problemType(res)).toBe("/problems/validation");
    }
    expect(await holidaysNow()).toEqual(was);
    expect(await branchDatesOf(CHERAS)).toEqual([]);
  });
});

describe("closed dates already gone by", () => {
  it("stay as public holidays whatever the Owner's save leaves out, and can't be added or reworded", async () => {
    const was = await holidaysNow();
    const audited = (await auditOf("settings.public_holidays")).length;

    const res = await putHolidays(staff.owner, { holidays: was.filter((h) => h.date >= TODAY) });
    expect(res.status).toBe(200);
    expect(await holidaysNow()).toEqual(was);
    expect((await putHolidays(staff.owner, { holidays: was })).status).toBe(200);
    expect(await auditOf("settings.public_holidays")).toHaveLength(audited);

    const newYear = was.find((h) => h.date === "2026-01-01")!;
    for (const holidays of [
      [...was, { date: "2026-12-01", branchId: null, reason: { en: "Late holiday" } }],
      was.map((h) => (h === newYear ? { ...h, reason: { en: "New Year" } } : h)),
    ]) {
      const refused = await putHolidays(staff.owner, { holidays });
      expect(refused.status).toBe(422);
      expect(await problemType(refused)).toBe("/problems/past-date");
    }
    expect(await holidaysNow()).toEqual(was);
  });

  it("stay as a Branch's own dates whatever its Manager's save leaves out, and can't be added or reworded", async () => {
    const waterCut = { date: "2026-12-01", reason: { en: "Water cut" } };
    await pg.db.insert(s.closedDate).values({ branchId: CHERAS, kind: "branch", ...waterCut });
    const listed = async () =>
      (await closedDates(staff.manager))
        .filter((d) => d.kind === "branch")
        .map(({ date, reason, editable }) => ({ date, reason, editable }));
    expect(await listed()).toEqual([{ ...waterCut, editable: false }]);

    expect((await putBranchDates(staff.manager, CHERAS, { dates: [] })).status).toBe(200);
    expect(await branchDatesOf(CHERAS)).toEqual(["2026-12-01"]);

    for (const dates of [
      [waterCut, { date: "2026-12-05", reason: { en: "Closed" } }],
      [{ ...waterCut, reason: { en: "No water" } }],
    ]) {
      const refused = await putBranchDates(staff.manager, CHERAS, { dates });
      expect(refused.status).toBe(422);
      expect(await problemType(refused)).toBe("/problems/past-date");
    }

    const today = { date: TODAY, reason: { en: "Closed early" } };
    const res = await putBranchDates(staff.manager, CHERAS, { dates: [waterCut, today] });
    expect(res.status).toBe(200);
    expect(await listed()).toEqual([
      { ...waterCut, editable: false },
      { ...today, editable: true },
    ]);
    expect((await auditOf("settings.closed_dates", staff.manager))[0]).toMatchObject({
      before: { dates: [] },
      after: { dates: [{ branchId: CHERAS, ...today }] },
    });
  });
});
