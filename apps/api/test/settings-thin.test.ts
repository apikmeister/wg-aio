import { v7 as uuid } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCacheRefresher } from "../src/cache.js";
import * as s from "../src/db/schema/index.js";
import { json } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt, problemType } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { startFakeWeb } from "./fake-web.js";
import { makeCustomer, makeVehicle } from "./fixtures.js";
import { settingsHelpers } from "./settings-support.js";
import type { Site } from "./settings-support.js";
import { config } from "./support.js";

const pg = useDb();
const web = await startFakeWeb();
afterAll(() => web.stop());
const t = gatedApp(pg, () => ({ cache: createCacheRefresher({ webUrl: web.url, key: config.cacheRefreshKey }) }));
const world = billingWorld(pg, t);
const { ids, bays, staff, SERVICE, makeClubCustomer } = world;
const { read, reauth, auditOf, refusedToAllButOwner } = settingsHelpers(t, world);

const SIZES = ["S", "M", "L", "XL"] as const;
const tags = (set: string) => [{ tags: [`${set}:en`, `${set}:ms`, `${set}:zh-CN`] }];

beforeAll(async () => {
  await pg.db.insert(s.serviceRate).values(
    SIZES.flatMap((sizeClass, i) => [
      { serviceId: SERVICE.polish, sizeClass, priceSen: 42000 + i * 10000, durationMin: 360 + i * 60 },
      { serviceId: SERVICE.coating, sizeClass, priceSen: 43000 + i * 10000, durationMin: 180 + i * 30 },
    ]),
  );
});

// what changed on the public site, and that nothing else did
async function refreshedDuring<T>(change: () => T | Promise<T>) {
  const since = web.calls.length;
  const result = await change();
  return { result, refreshed: web.calls.slice(since).map((c) => c.body) };
}

async function rejectsAll(call: (body: unknown) => Response | Promise<Response>, bad: unknown[]) {
  for (const body of bad) {
    const res = await call(body);
    expect(res.status, JSON.stringify(body).slice(0, 200)).toBe(400);
    expect(await problemType(res)).toBe("/problems/validation");
  }
}

type Rates<K extends string> = { services: { id: string; code: string; name: { en: string } }[]; rates: Rate<K>[] };
type Rate<K extends string> = { serviceId: string; sizeClass: string } & Record<K, number>;

describe("prices", () => {
  it("shows the Owner every Size Class price, with the Services they belong to", async () => {
    const view = await read<Rates<"priceSen">>("admin", "/api/admin/settings/prices", staff.owner);
    // in menu order, the code breaking a tie
    expect(view.services).toEqual([
      { id: SERVICE.coating, code: "ceramic_coating", name: { en: "Ceramic Coating" } },
      { id: SERVICE.polish, code: "fine_polish", name: { en: "Fine Polish" } },
    ]);
    expect(view.rates).toHaveLength(8);
    expect(view.rates).toContainEqual({ serviceId: SERVICE.polish, sizeClass: "M", priceSen: 52000 });
    expect(view.rates).toContainEqual({ serviceId: SERVICE.coating, sizeClass: "XL", priceSen: 73000 });
  });

  it("lets the Owner change one after re-entering the password, read back and audited", async () => {
    const priceOf = async () =>
      (await read<Rates<"priceSen">>("admin", "/api/admin/settings/prices", staff.owner)).rates.find(
        (r) => r.serviceId === SERVICE.coating && r.sizeClass === "S",
      )!.priceSen;
    const was = await priceOf();
    const body = { rates: [{ serviceId: SERVICE.coating, sizeClass: "S", priceSen: was + 1000 }] };
    await reauth(staff.owner);
    const { result: res, refreshed } = await refreshedDuring(() =>
      t.put("admin", "/api/admin/settings/prices", { cookie: staff.owner.cookie, body }),
    );
    expect(res.status).toBe(200);
    expect(await priceOf()).toBe(was + 1000);
    expect(refreshed).toEqual(tags("prices"));
    expect((await auditOf("settings.prices"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { rates: [{ service: "ceramic_coating", sizeClass: "S", priceSen: was }] },
      after: { rates: [{ service: "ceramic_coating", sizeClass: "S", priceSen: was + 1000 }] },
    });
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/prices", { cookie: who.cookie }));
  });
});

const durations = () => read<Rates<"durationMin">>("admin", "/api/admin/settings/durations", staff.owner);
const putDurations = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/durations", { cookie: who.cookie, body });
const durationOf = async (serviceId: string, sizeClass: string) =>
  (await durations()).rates.find((r) => r.serviceId === serviceId && r.sizeClass === sizeClass)!.durationMin;

describe("durations", () => {
  it("lets the Owner change a Size Class duration, read back, audited and refreshed on the public site", async () => {
    const was = await durationOf(SERVICE.polish, "L");
    const { result: res, refreshed } = await refreshedDuring(() =>
      putDurations(staff.owner, {
        rates: [
          { serviceId: SERVICE.polish, sizeClass: "L", durationMin: was + 30 },
          { serviceId: SERVICE.coating, sizeClass: "S", durationMin: 180 },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await durationOf(SERVICE.polish, "L")).toBe(was + 30);
    expect(await durationOf(SERVICE.coating, "S")).toBe(180);
    expect(refreshed).toEqual(tags("prices"));
    expect((await auditOf("settings.durations"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { rates: [{ service: "fine_polish", sizeClass: "L", durationMin: was }] },
      after: { rates: [{ service: "fine_polish", sizeClass: "L", durationMin: was + 30 }] },
    });
  });

  it("needs no password re-entry, and audits nothing when nothing changed", async () => {
    const audited = (await auditOf("settings.durations")).length;
    const same = await durationOf(SERVICE.coating, "M");
    const res = await putDurations(staff.owner, {
      rates: [{ serviceId: SERVICE.coating, sizeClass: "M", durationMin: same }],
    });
    expect(res.status).toBe(200);
    expect(await auditOf("settings.durations")).toHaveLength(audited);
  });

  it("leaves the durations Bookings were made with alone", async () => {
    const booked = await bookedOn(bays[9]!, "2026-12-18 09:00", "2026-12-18 10:00");
    const detail = () =>
      read<{ readyAt: string; lines: unknown[] }>("admin", `/api/admin/bookings/${booked.id}`, staff.owner);
    const before = await detail();
    expect(before.lines).toEqual([expect.objectContaining({ serviceId: SERVICE.polish, durationMin: 60 })]);
    const res = await putDurations(staff.owner, {
      rates: [{ serviceId: SERVICE.polish, sizeClass: "M", durationMin: 600 }],
    });
    expect(res.status).toBe(200);
    expect(await detail()).toEqual(before);
  });

  it("refuses a Service that isn't priced by Size Class", async () => {
    const res = await putDurations(staff.owner, {
      rates: [{ serviceId: SERVICE.ppf, sizeClass: "M", durationMin: 600 }],
    });
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/unknown-rate");
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const body = { rates: [{ serviceId: SERVICE.polish, sizeClass: "S", durationMin: 30 }] };
    await refusedToAllButOwner((who, site) => putDurations(who, body, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/durations", { cookie: who.cookie }));
    expect(await durationOf(SERVICE.polish, "S")).not.toBe(30);
  });

  it("rejects durations outside the contract", async () => {
    const rate = { serviceId: SERVICE.polish, sizeClass: "M", durationMin: 420 };
    await rejectsAll(
      (body) => putDurations(staff.owner, body),
      [
        { rates: [] },
        { rates: [{ ...rate, durationMin: 0 }] },
        { rates: [{ ...rate, durationMin: 90.5 }] },
        { rates: [{ ...rate, durationMin: 10081 }] },
        { rates: [{ ...rate, sizeClass: "XXL" }] },
        { rates: [{ ...rate, serviceId: "fine_polish" }] },
        { rates: [{ ...rate, priceSen: 100 }] },
        { rates: [rate, rate] },
        { rates: [rate], extra: true },
      ],
    );
  });
});

// a confirmed Booking holding a Bay, with one line of the Service
let plates = 0;
async function bookedOn(bayId: string, from: string, to: string, serviceId = SERVICE.polish, branchId = ids.branch) {
  const customer = await makeCustomer(pg.db);
  const vehicle = await makeVehicle(pg.db, customer.id, { plate: `WTB ${1000 + plates++}` });
  const range = `[${myt(from)},${myt(to)})`;
  const [booking] = await pg.db
    .insert(s.booking)
    .values({
      code: `B${uuid().slice(-8).toUpperCase()}`,
      branchId,
      bayId,
      timeRange: range,
      customerId: customer.id,
      vehicleId: vehicle.id,
      kind: "service",
      status: "confirmed",
      sizeClass: "M",
      depositRequiredSen: 0,
      source: "staff",
      createdByLoginId: staff.desk.id,
      qrTokenHash: Buffer.from(uuid()),
    })
    .returning();
  await pg.db
    .insert(s.bookingLine)
    .values({ bookingId: booking!.id, seq: 1, serviceId, priceSen: 52000, durationMin: 60 });
  await pg.db.insert(s.bayClaim).values({ bayId, timeRange: range, bookingId: booking!.id });
  return booking!;
}

type Branches = { branches: { id: string; code: string; name: { en: string } }[] };
type DayHours = { branchId: string; weekday: number; opensAt: string | null; closesAt: string | null };

const hours = () => read<Branches & { hours: DayHours[] }>("admin", "/api/admin/settings/branch-hours", staff.owner);
const putHours = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/branch-hours", { cookie: who.cookie, body });
const dayAt = async (branchId: string, weekday: number) =>
  (await hours()).hours.find((h) => h.branchId === branchId && h.weekday === weekday);

describe("Branch hours", () => {
  it("lists every Branch's week", async () => {
    const view = await hours();
    expect(view.branches.map((b) => b.id)).toEqual(expect.arrayContaining([ids.branch, ids.otherBranch]));
    expect(view.hours.filter((h) => h.branchId === ids.branch)).toEqual(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ branchId: ids.branch, weekday, opensAt: "08:00", closesAt: "18:00" })),
    );
  });

  it("lets the Owner close a weekday and move another's hours, audited and refreshed on the public site", async () => {
    const { result: res, refreshed } = await refreshedDuring(() =>
      putHours(staff.owner, {
        hours: [
          { branchId: ids.otherBranch, weekday: 0, opensAt: null, closesAt: null },
          { branchId: ids.otherBranch, weekday: 1, opensAt: "09:30", closesAt: "18:00" },
          { branchId: ids.otherBranch, weekday: 2, opensAt: "08:00", closesAt: "18:00" },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await dayAt(ids.otherBranch, 0)).toEqual({
      branchId: ids.otherBranch,
      weekday: 0,
      opensAt: null,
      closesAt: null,
    });
    expect(await dayAt(ids.otherBranch, 1)).toMatchObject({ opensAt: "09:30", closesAt: "18:00" });
    expect(refreshed).toEqual(tags("branches"));
    expect((await auditOf("settings.branch_hours"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: {
        hours: [
          { branchId: ids.otherBranch, weekday: 0, opensAt: "08:00", closesAt: "18:00" },
          { branchId: ids.otherBranch, weekday: 1, opensAt: "08:00", closesAt: "18:00" },
        ],
      },
      after: {
        hours: [
          { branchId: ids.otherBranch, weekday: 0, opensAt: null, closesAt: null },
          { branchId: ids.otherBranch, weekday: 1, opensAt: "09:30", closesAt: "18:00" },
        ],
      },
    });
  });

  it("refuses a Branch that doesn't exist", async () => {
    const res = await putHours(staff.owner, {
      hours: [{ branchId: uuid(), weekday: 1, opensAt: "09:00", closesAt: "17:00" }],
    });
    expect(res.status).toBe(422);
    expect(await problemType(res)).toBe("/problems/unknown-branch");
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const body = { hours: [{ branchId: ids.branch, weekday: 3, opensAt: "11:00", closesAt: "12:00" }] };
    await refusedToAllButOwner((who, site) => putHours(who, body, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/branch-hours", { cookie: who.cookie }));
    expect(await dayAt(ids.branch, 3)).toMatchObject({ opensAt: "08:00", closesAt: "18:00" });
  });

  it("rejects hours outside the contract", async () => {
    const day = { branchId: ids.branch, weekday: 1, opensAt: "09:00", closesAt: "17:00" };
    await rejectsAll(
      (body) => putHours(staff.owner, body),
      [
        { hours: [] },
        { hours: [{ ...day, weekday: 7 }] },
        { hours: [{ ...day, opensAt: "9:00" }] },
        { hours: [{ ...day, closesAt: "24:00" }] },
        { hours: [{ ...day, opensAt: "17:00", closesAt: "09:00" }] },
        { hours: [{ ...day, closesAt: null }] },
        { hours: [day, day] },
        { hours: [{ ...day, branch: "kd" }] },
      ],
    );
  });
});

type BayRow = { id: string; branchId: string; code: string; type: string; active: boolean };

const bayList = async () =>
  (await read<Branches & { bays: BayRow[] }>("admin", "/api/admin/settings/bays", staff.owner)).bays;
const putBays = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/bays", { cookie: who.cookie, body });
const bayRow = async (id: string) => (await bayList()).find((b) => b.id === id)!;

describe("Bays", () => {
  it("lets the Owner add a Bay and rename another, read back and audited", async () => {
    const g2 = await bayRow(bays[1]!);
    const { result: res, refreshed } = await refreshedDuring(() =>
      putBays(staff.owner, {
        bays: [
          { id: null, branchId: ids.otherBranch, code: "W1", type: "wash", active: true },
          { ...g2, code: "G2A" },
        ],
      }),
    );
    expect(res.status).toBe(200);
    const saved = (await json<{ bays: BayRow[] }>(res)).bays;
    const added = saved.find((b) => b.code === "W1")!;
    expect(added).toEqual({
      id: expect.any(String),
      branchId: ids.otherBranch,
      code: "W1",
      type: "wash",
      active: true,
    });
    expect(await bayRow(added.id)).toEqual(added);
    expect(await bayRow(g2.id)).toEqual({ ...g2, code: "G2A" });
    expect(refreshed).toEqual([]);
    expect((await auditOf("settings.bays"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { bays: [g2] },
      after: { bays: [added, { ...g2, code: "G2A" }] },
    });
  });

  it("deactivates a Bay with no Bay time to come, but never one that still has some", async () => {
    const free = await bayRow(bays[2]!);
    await bookedOn(free.id, "2026-12-01 09:00", "2026-12-01 10:00");
    expect((await putBays(staff.owner, { bays: [{ ...free, active: false }] })).status).toBe(200);
    expect(await bayRow(free.id)).toMatchObject({ active: false });

    const busy = await bayRow(bays[3]!);
    await bookedOn(busy.id, "2026-12-20 09:00", "2026-12-20 10:00");
    for (const change of [{ active: false }, { type: "wash" }]) {
      const res = await putBays(staff.owner, { bays: [{ ...busy, ...change }] });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/bay-in-use");
    }
    expect(await bayRow(busy.id)).toEqual(busy);
  });

  it("refuses a code the Branch already uses, and a Bay or Branch that isn't there", async () => {
    const g5 = await bayRow(bays[4]!);
    const taken = await putBays(staff.owner, {
      bays: [{ id: null, branchId: ids.branch, code: g5.code, type: "general", active: true }],
    });
    expect(taken.status).toBe(422);
    expect(await problemType(taken)).toBe("/problems/bay-code-taken");
    for (const bay of [
      { ...g5, id: uuid() },
      { ...g5, branchId: ids.otherBranch },
    ]) {
      const res = await putBays(staff.owner, { bays: [bay] });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe("/problems/unknown-bay");
    }
    const nowhere = await putBays(staff.owner, {
      bays: [{ id: null, branchId: uuid(), code: "G1", type: "general", active: true }],
    });
    expect(nowhere.status).toBe(422);
    expect(await problemType(nowhere)).toBe("/problems/unknown-branch");
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const g6 = await bayRow(bays[5]!);
    await refusedToAllButOwner((who, site) => putBays(who, { bays: [{ ...g6, active: false }] }, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/bays", { cookie: who.cookie }));
    expect(await bayRow(g6.id)).toEqual(g6);
  });

  it("rejects Bays outside the contract", async () => {
    const bay = { id: null, branchId: ids.branch, code: "W9", type: "wash", active: true };
    await rejectsAll(
      (body) => putBays(staff.owner, body),
      [
        { bays: [] },
        { bays: [{ ...bay, code: "" }] },
        { bays: [{ ...bay, code: "w9" }] },
        { bays: [{ ...bay, code: "TOOLONGCODE" }] },
        { bays: [{ ...bay, type: "ppf" }] },
        { bays: [{ ...bay, active: "yes" }] },
        { bays: [{ ...bay, id: undefined }] },
        { bays: [bay, bay] },
        {
          bays: [
            { ...bay, id: bays[6] },
            { ...bay, id: bays[6], code: "W8" },
          ],
        },
        { bays: [{ ...bay, sort: 1 }] },
      ],
    );
  });
});

type Offer = { branchId: string; serviceIds: string[] };

const offers = () =>
  read<Branches & { services: { id: string }[]; offers: Offer[] }>(
    "admin",
    "/api/admin/settings/branch-services",
    staff.owner,
  );
const putOffers = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/branch-services", { cookie: who.cookie, body });
const offeredAt = async (branchId: string) =>
  [...((await offers()).offers.find((o) => o.branchId === branchId)?.serviceIds ?? [])].sort();

describe("Services each Branch offers", () => {
  it("lets the Owner set each Branch's Services, read back and audited", async () => {
    const view = await offers();
    expect(view.services.map((x) => x.id).sort()).toEqual([SERVICE.polish, SERVICE.coating, SERVICE.ppf].sort());
    const { result: res, refreshed } = await refreshedDuring(() =>
      putOffers(staff.owner, {
        offers: [
          { branchId: ids.branch, serviceIds: [SERVICE.polish, SERVICE.coating] },
          { branchId: ids.otherBranch, serviceIds: [SERVICE.polish] },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(await offeredAt(ids.branch)).toEqual([SERVICE.polish, SERVICE.coating].sort());
    expect(await offeredAt(ids.otherBranch)).toEqual([SERVICE.polish]);
    expect(refreshed).toEqual([]);
    expect((await auditOf("settings.branch_services"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: {
        offers: [
          { branchId: ids.branch, services: [] },
          { branchId: ids.otherBranch, services: [] },
        ],
      },
      after: {
        offers: [
          { branchId: ids.branch, services: ["ceramic_coating", "fine_polish"] },
          { branchId: ids.otherBranch, services: ["fine_polish"] },
        ],
      },
    });
  });

  it("won't drop a Service a Booking to come still has, though a past one doesn't hold it", async () => {
    await putOffers(staff.owner, { offers: [{ branchId: ids.branch, serviceIds: [SERVICE.polish, SERVICE.coating] }] });
    await bookedOn(bays[7]!, "2026-12-02 09:00", "2026-12-02 10:00", SERVICE.coating);
    const res = await putOffers(staff.owner, { offers: [{ branchId: ids.branch, serviceIds: [SERVICE.polish] }] });
    expect(res.status).toBe(200);
    expect(await offeredAt(ids.branch)).toEqual([SERVICE.polish]);

    await bookedOn(bays[8]!, "2026-12-21 09:00", "2026-12-21 10:00", SERVICE.polish);
    const busy = await putOffers(staff.owner, { offers: [{ branchId: ids.branch, serviceIds: [] }] });
    expect(busy.status).toBe(422);
    expect(await problemType(busy)).toBe("/problems/service-in-use");
    expect(await offeredAt(ids.branch)).toEqual([SERVICE.polish]);
  });

  it("refuses a Branch or Service that isn't there", async () => {
    for (const [offer, slug] of [
      [{ branchId: uuid(), serviceIds: [] }, "unknown-branch"],
      [{ branchId: ids.branch, serviceIds: [uuid()] }, "unknown-service"],
    ] as const) {
      const res = await putOffers(staff.owner, { offers: [offer] });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    }
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const was = await offeredAt(ids.otherBranch);
    const body = { offers: [{ branchId: ids.otherBranch, serviceIds: [] }] };
    await refusedToAllButOwner((who, site) => putOffers(who, body, site));
    await refusedToAllButOwner((who, site) =>
      t.get(site, "/api/admin/settings/branch-services", { cookie: who.cookie }),
    );
    expect(await offeredAt(ids.otherBranch)).toEqual(was);
  });

  it("rejects offers outside the contract", async () => {
    const offer = { branchId: ids.branch, serviceIds: [SERVICE.polish] };
    await rejectsAll(
      (body) => putOffers(staff.owner, body),
      [
        { offers: [] },
        { offers: [offer, offer] },
        { offers: [{ ...offer, serviceIds: [SERVICE.polish, SERVICE.polish] }] },
        { offers: [{ ...offer, serviceIds: ["fine_polish"] }] },
        { offers: [{ branchId: ids.branch }] },
        { offers: [offer], all: true },
      ],
    );
  });
});

const careMonths = async () =>
  (await read<{ months: number }>("admin", "/api/admin/settings/care-reminder", staff.owner)).months;
const putCare = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/care-reminder", { cookie: who.cookie, body });

describe("Care Reminder interval", () => {
  it("is 3 months until the Owner changes it, and a change leaves reminders already set alone", async () => {
    expect(await careMonths()).toBe(3);
    const member = await makeClubCustomer();
    const vehicle = await makeVehicle(pg.db, member.customerId, { plate: `WTB ${1000 + plates++}` });
    await pg.db.insert(s.careReminder).values({ vehicleId: vehicle.id, dueOn: "2027-03-12" });
    const reminder = async () =>
      (await read<{ careReminder: { dueOn: string } | null }>("club", `/api/club/vehicles/${vehicle.id}`, member))
        .careReminder;
    expect(await reminder()).toMatchObject({ dueOn: "2027-03-12" });

    const { result: res, refreshed } = await refreshedDuring(() => putCare(staff.owner, { months: 6 }));
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ months: 6 });
    expect(await careMonths()).toBe(6);
    expect(refreshed).toEqual([]);
    expect((await auditOf("settings.care_reminder"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { months: 3 },
      after: { months: 6 },
    });
    expect(await reminder()).toMatchObject({ dueOn: "2027-03-12" });
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const was = await careMonths();
    await refusedToAllButOwner((who, site) => putCare(who, { months: 12 }, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/care-reminder", { cookie: who.cookie }));
    expect(await careMonths()).toBe(was);
  });

  it("rejects an interval outside the contract", async () => {
    await rejectsAll(
      (body) => putCare(staff.owner, body),
      [{ months: 0 }, { months: 25 }, { months: 1.5 }, { months: "6" }, {}, { months: 6, days: 2 }],
    );
  });
});

type Reward = {
  id: string;
  company: string;
  name: Record<string, string>;
  description: Record<string, string>;
  pointsCost: number;
  covers: { valueSen: number } | { serviceId: string };
  active: boolean;
};

// the catalogue as the Owner edits it, without whether a Voucher has been got from each
const rewardList = async () =>
  (
    await read<{ services: unknown[]; rewards: (Reward & { issued: boolean })[] }>(
      "admin",
      "/api/admin/settings/rewards",
      staff.owner,
    )
  ).rewards.map((r) => {
    const row: Partial<typeof r> = { ...r };
    delete row.issued;
    return row as Reward;
  });
const putRewards = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/rewards", { cookie: who.cookie, body });

const CAR_REWARD = {
  id: null,
  company: "wg_automotives",
  name: { en: "RM1,000 off your next car" },
  description: { en: "Off the price of any car from Wheelersgate Automotives." },
  pointsCost: 5000,
  covers: { valueSen: 100000 },
  active: true,
};

describe("Rewards catalogue", () => {
  it("lets the Owner add and change Rewards, read back, audited and refreshed on the public site", async () => {
    const polishReward = {
      ...CAR_REWARD,
      company: "wg_detailing",
      name: { en: "A free Fine Polish", ms: "Fine Polish percuma" },
      description: { en: "One Fine Polish at any Branch." },
      pointsCost: 4000,
      covers: { serviceId: SERVICE.polish },
    };
    const { result: res, refreshed } = await refreshedDuring(() =>
      putRewards(staff.owner, { rewards: [CAR_REWARD, polishReward] }),
    );
    expect(res.status).toBe(200);
    const saved = (await json<{ rewards: Reward[] }>(res)).rewards;
    expect(saved).toEqual([
      { ...CAR_REWARD, id: expect.any(String) },
      { ...polishReward, id: expect.any(String) },
    ]);
    expect(await rewardList()).toEqual(expect.arrayContaining(saved));
    expect(refreshed).toEqual(tags("rewards"));
    expect((await auditOf("settings.rewards"))[0]).toMatchObject({
      before: { rewards: [] },
      after: { rewards: saved },
    });

    const car = saved[0]!;
    const changed = { ...car, pointsCost: 6000, active: false };
    expect((await putRewards(staff.owner, { rewards: [changed] })).status).toBe(200);
    expect((await rewardList()).find((r) => r.id === car.id)).toEqual(changed);
    expect((await auditOf("settings.rewards"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { rewards: [car] },
      after: { rewards: [changed] },
    });
  });

  it("keeps what a Reward is once a Voucher has been got from it; the Owner adds a new one instead", async () => {
    const [issued] = (await json<{ rewards: Reward[] }>(await putRewards(staff.owner, { rewards: [CAR_REWARD] })))
      .rewards;
    const member = await makeClubCustomer();
    await pg.db.insert(s.voucher).values({
      customerId: member.customerId,
      companyId: ids.automotives,
      rewardId: issued!.id,
      kind: "reward",
      covers: { valueSen: 100000 },
      pointsSpent: 5000,
      tokenHash: Buffer.from(uuid()),
      expiresAt: new Date(myt("2027-06-12 08:00")),
      status: "active",
    });
    const wallet = () => read<{ vouchers: unknown[] }>("club", "/api/club/vouchers", member);
    const held = await wallet();
    expect(held.vouchers).toEqual([
      expect.objectContaining({ name: CAR_REWARD.name, covers: { valueSen: 100000 }, pointsSpent: 5000 }),
    ]);

    const audited = (await auditOf("settings.rewards")).length;
    for (const change of [
      { name: { en: "RM500 off your next car" } },
      { covers: { valueSen: 50000 } },
      { covers: { serviceId: SERVICE.polish } },
      { company: "wg_detailing" },
    ]) {
      const res = await putRewards(staff.owner, { rewards: [{ ...issued, ...change }] });
      expect(res.status, JSON.stringify(change)).toBe(422);
      expect(await problemType(res)).toBe("/problems/reward-issued");
    }
    expect(await auditOf("settings.rewards")).toHaveLength(audited);
    expect((await rewardList()).find((r) => r.id === issued!.id)).toEqual(issued);

    const retired = { ...issued!, pointsCost: 7000, description: { en: "No longer offered." }, active: false };
    const replacement = { ...CAR_REWARD, name: { en: "RM500 off your next car" }, covers: { valueSen: 50000 } };
    const res = await putRewards(staff.owner, { rewards: [retired, replacement] });
    expect(res.status).toBe(200);
    expect(await rewardList()).toEqual(expect.arrayContaining([retired, { ...replacement, id: expect.any(String) }]));
    expect(await wallet()).toEqual(held);
  });

  it("says which Rewards a Voucher has been got from", async () => {
    const [got, never] = (
      await json<{ rewards: Reward[] }>(
        await putRewards(staff.owner, { rewards: [CAR_REWARD, { ...CAR_REWARD, name: { en: "RM200 off a car" } }] }),
      )
    ).rewards;
    const member = await makeClubCustomer();
    await pg.db.insert(s.voucher).values({
      customerId: member.customerId,
      companyId: ids.automotives,
      rewardId: got!.id,
      kind: "reward",
      covers: { valueSen: 100000 },
      pointsSpent: 5000,
      tokenHash: Buffer.from(uuid()),
      expiresAt: new Date(myt("2027-06-12 08:00")),
      status: "active",
    });

    const { rewards } = await read<{ rewards: (Reward & { issued: boolean })[] }>(
      "admin",
      "/api/admin/settings/rewards",
      staff.owner,
    );
    expect(rewards.find((r) => r.id === got!.id)).toEqual({ ...got, issued: true });
    expect(rewards.find((r) => r.id === never!.id)).toEqual({ ...never, issued: false });
  });

  it("can only be changed by the Owner once a Voucher has been got from it", { timeout: 30_000 }, async () => {
    const [issued] = (await json<{ rewards: Reward[] }>(await putRewards(staff.owner, { rewards: [CAR_REWARD] })))
      .rewards;
    const member = await makeClubCustomer();
    await pg.db.insert(s.voucher).values({
      customerId: member.customerId,
      companyId: ids.automotives,
      rewardId: issued!.id,
      kind: "reward",
      covers: { valueSen: 100000 },
      pointsSpent: 5000,
      tokenHash: Buffer.from(uuid()),
      expiresAt: new Date(myt("2027-06-12 08:00")),
      status: "active",
    });
    await refusedToAllButOwner((who, site) => putRewards(who, { rewards: [{ ...issued, active: false }] }, site));
    expect((await rewardList()).find((r) => r.id === issued!.id)).toEqual(issued);
  });

  it("refuses a Reward or Service that isn't there", async () => {
    for (const [reward, slug] of [
      [{ ...CAR_REWARD, id: uuid() }, "unknown-reward"],
      [{ ...CAR_REWARD, covers: { serviceId: uuid() } }, "unknown-service"],
    ] as const) {
      const res = await putRewards(staff.owner, { rewards: [reward] });
      expect(res.status).toBe(422);
      expect(await problemType(res)).toBe(`/problems/${slug}`);
    }
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const was = await rewardList();
    await refusedToAllButOwner((who, site) => putRewards(who, { rewards: [CAR_REWARD] }, site));
    await refusedToAllButOwner((who, site) => t.get(site, "/api/admin/settings/rewards", { cookie: who.cookie }));
    expect(await rewardList()).toEqual(was);
  });

  it("rejects Rewards outside the contract", async () => {
    const r = CAR_REWARD;
    await rejectsAll(
      (body) => putRewards(staff.owner, body),
      [
        { rewards: [] },
        { rewards: [{ ...r, pointsCost: 0 }] },
        { rewards: [{ ...r, pointsCost: 10.5 }] },
        { rewards: [{ ...r, covers: { valueSen: 0 } }] },
        { rewards: [{ ...r, covers: { valueSen: 100000, serviceId: SERVICE.polish } }] },
        { rewards: [{ ...r, name: { ms: "RM1,000 kereta" } }] },
        { rewards: [{ ...r, name: { en: "  " } }] },
        { rewards: [{ ...r, description: { en: "x".repeat(501) } }] },
        { rewards: [{ ...r, company: "wg_showroom" }] },
        { rewards: [{ ...r, id: undefined }] },
        { rewards: [{ ...r, voucherMonths: 6 }] },
      ],
    );
  });
});

type Finance = { rateBp: number; downPct: number; years: number };
type Contact = {
  phone: string | null;
  address: Record<string, string> | null;
  mapUrl: string | null;
  finance: Finance;
};
const START_FINANCE: Finance = { rateBp: 300, downPct: 10, years: 9 };

const showroomContact = async () => read<Contact>("admin", "/api/admin/settings/showroom-contact", staff.owner);
const putContact = (who: Cookie, body: unknown, site: Site = "admin") =>
  t.put(site, "/api/admin/settings/showroom-contact", { cookie: who.cookie, body });

const SHOWROOM = {
  phone: "011-0000 0505",
  address: { en: "Lot 5, Jalan Kereta, 47810 Petaling Jaya", ms: "Lot 5, Jalan Kereta, 47810 Petaling Jaya" },
  mapUrl: "https://maps.example.com/?q=Lot+5",
  finance: START_FINANCE,
};

describe("Showroom contact", () => {
  beforeAll(async () => {
    const [car] = await pg.db
      .insert(s.vehicle)
      .values({ make: "Toyota", model: "Vios 1.5 G", year: 2022, sizeClass: "S", isStock: true })
      .returning();
    await pg.db.insert(s.listing).values({
      vehicleId: car!.id,
      priceSen: 6_880_000,
      description: { en: "2022 Toyota Vios." },
      body: "sedan",
      transmission: "automatic",
      mileageKm: 20_000,
      status: "available",
      published: true,
    });
  });

  const publicCar = async () =>
    (await read<{ listings: { showroom: unknown; finance: Finance }[] }>("root", "/api/public/listings")).listings[0]!;
  const publicShowroom = async () => (await publicCar()).showroom;

  it("lets the Owner set the sales number, address and map, shown on every public Listing", async () => {
    expect(await showroomContact()).toEqual({ phone: null, address: null, mapUrl: null, finance: START_FINANCE });
    expect(await publicShowroom()).toBeNull();

    const { result: res, refreshed } = await refreshedDuring(() => putContact(staff.owner, SHOWROOM));
    expect(res.status).toBe(200);
    const saved = { ...SHOWROOM, phone: "+601100000505" };
    expect(await json(res)).toEqual(saved);
    expect(await showroomContact()).toEqual(saved);
    expect(refreshed).toEqual(tags("listings"));
    expect(await publicShowroom()).toEqual({
      name: "Wheelersgate Automotives",
      phone: saved.phone,
      address: saved.address,
      mapUrl: saved.mapUrl,
    });
    expect((await auditOf("settings.showroom_contact"))[0]).toMatchObject({
      actor: { id: staff.owner.id },
      before: { phone: null, address: null, mapUrl: null },
      after: saved,
    });
  });

  it("needs no password re-entry, and audits and refreshes nothing when nothing changed", async () => {
    const audited = (await auditOf("settings.showroom_contact")).length;
    const { result: res, refreshed } = await refreshedDuring(() =>
      putContact(staff.owner, { ...SHOWROOM, phone: "+60 11-0000 0505" }),
    );
    expect(res.status).toBe(200);
    expect(refreshed).toEqual([]);
    expect(await auditOf("settings.showroom_contact")).toHaveLength(audited);

    const cleared = await putContact(staff.owner, { ...SHOWROOM, mapUrl: null });
    expect(await json(cleared)).toMatchObject({ mapUrl: null });
    expect((await auditOf("settings.showroom_contact"))[0]).toMatchObject({
      before: { mapUrl: SHOWROOM.mapUrl },
      after: { mapUrl: null },
    });
  });

  it("sets where a car's monthly estimate starts, shown on every public Listing and audited", async () => {
    const finance = { rateBp: 275, downPct: 20, years: 7 };
    const { result: res, refreshed } = await refreshedDuring(() => putContact(staff.owner, { ...SHOWROOM, finance }));
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({ finance });
    expect(refreshed).toEqual(tags("listings"));
    expect((await publicCar()).finance).toEqual(finance);
    expect((await auditOf("settings.showroom_contact"))[0]).toMatchObject({
      before: { finance: START_FINANCE },
      after: { finance },
    });
    expect((await putContact(staff.owner, SHOWROOM)).status).toBe(200);
  });

  it("refuses a number that isn't a Malaysian mobile, a blank address and a map link that isn't https", async () => {
    const was = await showroomContact();
    for (const [body, path] of [
      [{ ...SHOWROOM, phone: "03-1234 5678" }, "phone"],
      [{ ...SHOWROOM, phone: "call us" }, "phone"],
      [{ ...SHOWROOM, address: { en: "   " } }, "address.en"],
      [{ ...SHOWROOM, address: { ...SHOWROOM.address, "zh-CN": " " } }, "address.zh-CN"],
      [{ ...SHOWROOM, mapUrl: "http://maps.example.com/" }, "mapUrl"],
      [{ ...SHOWROOM, mapUrl: "javascript:alert(1)" }, "mapUrl"],
      [{ ...SHOWROOM, mapUrl: "not a link" }, "mapUrl"],
    ] as const) {
      const res = await putContact(staff.owner, body);
      expect(res.status, path).toBe(422);
      const problem = await json<{ type: string; errors: { path: string }[] }>(res);
      expect(problem.type).toBe("/problems/validation");
      expect(problem.errors.map((e) => e.path)).toEqual([path]);
    }
    expect(await showroomContact()).toEqual(was);
  });

  it("is the Owner's alone, on the admin site", { timeout: 30_000 }, async () => {
    const was = await showroomContact();
    await refusedToAllButOwner((who, site) => putContact(who, { ...SHOWROOM, phone: "011-0000 0606" }, site));
    await refusedToAllButOwner((who, site) =>
      t.get(site, "/api/admin/settings/showroom-contact", { cookie: who.cookie }),
    );
    expect(await showroomContact()).toEqual(was);
  });

  it("rejects a contact outside the contract", async () => {
    await rejectsAll(
      (body) => putContact(staff.owner, body),
      [
        {},
        { ...SHOWROOM, phone: undefined },
        { ...SHOWROOM, phone: "0".repeat(31) },
        { ...SHOWROOM, address: { ms: "Lot 5" } },
        { ...SHOWROOM, address: { en: "x".repeat(201) } },
        { ...SHOWROOM, address: { ...SHOWROOM.address, ta: "x" } },
        { ...SHOWROOM, mapUrl: `https://maps.example.com/${"x".repeat(500)}` },
        { ...SHOWROOM, name: "Wheelersgate" },
        { ...SHOWROOM, finance: undefined },
        { ...SHOWROOM, finance: { ...START_FINANCE, years: 10 } },
        { ...SHOWROOM, finance: { ...START_FINANCE, downPct: 95 } },
        { ...SHOWROOM, finance: { ...START_FINANCE, rateBp: -1 } },
        { ...SHOWROOM, finance: { ...START_FINANCE, rateBp: 2.5 } },
      ],
    );
  });
});
