import { beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT, with no setting for the notice period
const t = authApp(pg);

type BayType = "wash" | "general" | "film";
type Starts = { start: string; readyAt: string }[];

const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();
const on = (day: string, times: string[], minutes: number) =>
  times.map((time) => {
    const start = myt(`${day} ${time}`);
    return { start, readyAt: new Date(Date.parse(start) + minutes * 60_000).toISOString() };
  });

const SERVICE: Record<string, string> = {};
let companyId: string;
let n = 0;

async function addService(
  code: string,
  bayType: BayType,
  priceSen: number,
  durationMin: number,
  extra: Partial<typeof s.service.$inferInsert> = {},
) {
  const [row] = await pg.db
    .insert(s.service)
    .values({
      code,
      name: { en: code },
      bayType,
      pricing: "size_class",
      isAddon: false,
      isWash: false,
      startsCareReminder: false,
      givesWarranty: false,
      bookableOnline: true,
      sort: ++n,
      ...extra,
    })
    .returning();
  await pg.db
    .insert(s.serviceRate)
    .values(
      (["S", "M", "L", "XL"] as const).map((sizeClass) => ({ serviceId: row!.id, sizeClass, priceSen, durationMin })),
    );
  SERVICE[code] = row!.id;
}

// a Branch open 08:00–18:00, offering everything but sanitising
async function makeBranch(bays: [string, BayType][], opts: { closedOnSunday?: boolean } = {}) {
  const i = ++n;
  const [branch] = await pg.db
    .insert(s.branch)
    .values({
      companyId,
      code: `t${i}`,
      name: { en: `Test ${i}` },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm: true,
    })
    .returning();
  const id = branch!.id;
  await pg.db
    .insert(s.branchHours)
    .values(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) =>
        opts.closedOnSunday && weekday === 0
          ? { branchId: id, weekday, opensAt: null, closesAt: null }
          : { branchId: id, weekday, opensAt: "08:00", closesAt: "18:00" },
      ),
    );
  await pg.db.insert(s.bay).values(bays.map(([code, type]) => ({ branchId: id, code, type, active: true })));
  await pg.db.insert(s.branchService).values(
    Object.entries(SERVICE)
      .filter(([code]) => code !== "sanitising")
      .map(([, serviceId]) => ({ branchId: id, serviceId })),
  );
  return id;
}

async function makeMember() {
  const { cookie, me } = await signInByOtp(t, pg.db);
  const vehicle = await makeVehicle(pg.db, me.customerId!);
  return { cookie, customerId: me.customerId!, vehicleId: vehicle.id };
}
type Member = Awaited<ReturnType<typeof makeMember>>;

const query = (q: Record<string, string | string[]>) =>
  Object.entries(q)
    .flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => `${k}=${x}`) : [`${k}=${v}`]))
    .join("&");

const availability = (m: Member, branchId: string, codes: string[], date: string) =>
  t.get(
    "club",
    `/api/club/booking/availability?${query({ branchId, vehicleId: m.vehicleId, serviceIds: codes.map((c) => SERVICE[c]!), date })}`,
    {
      cookie: m.cookie,
    },
  );
const startsOf = async (res: Response) => {
  expect(res.status).toBe(200);
  return ((await res.json()) as { starts: Starts }).starts;
};
const book = (m: Member, branchId: string, codes: string[], start: string) =>
  t.post("club", "/api/club/bookings", {
    body: { branchId, vehicleId: m.vehicleId, serviceIds: codes.map((c) => SERVICE[c]!), start },
    cookie: m.cookie,
  });

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  companyId = company!.id;
  await addService("premium_car_wash", "wash", 3000, 30, { isWash: true });
  await addService("hydro_sealant", "wash", 4000, 30, { isAddon: true, requiresAnyOf: [SERVICE.premium_car_wash!] });
  await addService("basic_polish", "general", 26000, 210, { family: "polish" });
  await addService("fine_polish", "general", 52000, 420, { family: "polish" });
  await addService("ceramic_coating", "general", 53000, 210, {
    isAddon: true,
    requiresAnyOf: [SERVICE.basic_polish!, SERVICE.fine_polish!],
  });
  // an Owner-set duration off the grid
  await addService("quick_detail", "general", 10000, 45);
  await addService("sanitising", "general", 6000, 30);
});

describe("the booking window", () => {
  it("offers 30-minute starts inside opening hours from 2 hours ahead", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["W1", "wash"]]);
    const res = await availability(m, branch, ["premium_car_wash"], "2026-12-12");
    // the whole day's hours, so the app can grey out what's too soon or taken
    expect(((await res.clone().json()) as { hours: unknown }).hours).toEqual({
      opensAt: myt("2026-12-12 08:00"),
      closesAt: myt("2026-12-12 18:00"),
    });
    expect(await startsOf(res)).toEqual(
      on(
        "2026-12-12",
        ["10:00", "10:30", "11:00", "11:30", "12:00", "12:30", "13:00", "13:30", "14:00"].concat([
          "14:30",
          "15:00",
          "15:30",
          "16:00",
          "16:30",
          "17:00",
          "17:30",
        ]),
        30,
      ),
    );
  });

  it("goes up to 30 days ahead and no further", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["W1", "wash"]]);
    // 30 days on from 08:00 on 12 Dec is 08:00 on 11 Jan
    expect(await startsOf(await availability(m, branch, ["premium_car_wash"], "2027-01-11"))).toEqual(
      on("2027-01-11", ["08:00"], 30),
    );
    expect(await startsOf(await availability(m, branch, ["premium_car_wash"], "2027-01-12"))).toEqual([]);
    expect(await startsOf(await availability(m, branch, ["premium_car_wash"], "2026-12-11"))).toEqual([]);
  });

  it("rounds the duration up to the next 30 minutes", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["G1", "general"]]);
    const res = await availability(m, branch, ["quick_detail"], "2026-12-14");
    const body = (await res.clone().json()) as { durationMin: number };
    expect(body.durationMin).toBe(60);
    const starts = await startsOf(res);
    expect(starts[0]).toEqual(on("2026-12-14", ["08:00"], 60)[0]);
    // the last hour-long start still finishes by 18:00
    expect(starts.at(-1)).toEqual(on("2026-12-14", ["17:00"], 60)[0]);
  });

  it("offers nothing on a closed weekday, a Branch closed date or a public holiday", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["W1", "wash"]], { closedOnSunday: true });
    await pg.db.insert(s.closedDate).values([
      { branchId: branch, date: "2026-12-15", kind: "branch", reason: { en: "Staff training" } },
      { branchId: null, date: "2026-12-16", kind: "public_holiday", reason: { en: "A holiday" } },
    ]);
    for (const day of ["2026-12-13", "2026-12-15", "2026-12-16"]) {
      const res = await availability(m, branch, ["premium_car_wash"], day);
      expect(await startsOf(res.clone()), day).toEqual([]);
      expect(((await res.json()) as { hours: unknown }).hours, day).toBeNull();
    }
    expect(await startsOf(await availability(m, branch, ["premium_car_wash"], "2026-12-14"))).toHaveLength(20);
  });

  it("refuses a start that isn't offered: off the grid, too soon, after closing or on a closed day", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["W1", "wash"]], { closedOnSunday: true });
    for (const start of ["2026-12-12 11:15", "2026-12-12 09:30", "2026-12-12 18:00", "2026-12-13 11:00"]) {
      const res = await book(m, branch, ["premium_car_wash"], myt(start));
      expect(res.status, start).toBe(422);
      expect(((await res.json()) as { type: string }).type).toBe("/problems/start-not-offered");
    }
  });
});

describe("the Add-on rules", () => {
  const refusedAs = async (res: Response, slug: string) => {
    expect(res.status).toBe(422);
    expect(((await res.json()) as { type: string }).type).toBe(`/problems/${slug}`);
  };

  it("refuses Ceramic Coating without a polish, Hydro Sealant without a wash, and two polishes", async () => {
    const m = await makeMember();
    const branch = await makeBranch([
      ["W1", "wash"],
      ["G1", "general"],
    ]);
    for (const codes of [["ceramic_coating"], ["hydro_sealant"], ["basic_polish", "fine_polish"]]) {
      await refusedAs(await availability(m, branch, codes, "2026-12-14"), "add-on-rule");
      await refusedAs(await book(m, branch, codes, myt("2026-12-14 09:00")), "add-on-rule");
    }
    expect((await availability(m, branch, ["ceramic_coating", "basic_polish"], "2026-12-14")).status).toBe(200);
    expect((await availability(m, branch, ["hydro_sealant", "premium_car_wash"], "2026-12-14")).status).toBe(200);
  });

  it("refuses a Service the Branch doesn't offer", async () => {
    const m = await makeMember();
    const branch = await makeBranch([["G1", "general"]]);
    await refusedAs(await availability(m, branch, ["sanitising"], "2026-12-14"), "service-not-offered");
    await refusedAs(await book(m, branch, ["sanitising"], myt("2026-12-14 09:00")), "service-not-offered");
  });
});

type Site = "root" | "club" | "admin";
type Call = { branchId: string; vehicleId: string; cookie?: string | undefined; site?: Site };

// each club endpoint, called for one Vehicle at one Branch
const ENDPOINTS: Record<string, (c: Call) => Response | Promise<Response>> = {
  options: (c) =>
    t.get(c.site ?? "club", `/api/club/booking/options?${query({ branchId: c.branchId, vehicleId: c.vehicleId })}`, {
      cookie: c.cookie,
    }),
  availability: (c) =>
    t.get(
      c.site ?? "club",
      `/api/club/booking/availability?${query({ branchId: c.branchId, vehicleId: c.vehicleId, serviceIds: [SERVICE.premium_car_wash!], date: "2026-12-14" })}`,
      { cookie: c.cookie },
    ),
  create: (c) =>
    t.post(c.site ?? "club", "/api/club/bookings", {
      body: {
        branchId: c.branchId,
        vehicleId: c.vehicleId,
        serviceIds: [SERVICE.premium_car_wash!],
        start: myt("2026-12-14 09:00"),
      },
      cookie: c.cookie,
    }),
};

describe.each(Object.entries(ENDPOINTS))("refusals on %s", (_name, call) => {
  it("refuses no session, the wrong site and an Admin session", async () => {
    const m = await makeMember();
    const branchId = await makeBranch([["W1", "wash"]]);
    const own = { branchId, vehicleId: m.vehicleId };
    expect((await call(own)).status).toBe(401);
    expect((await call({ ...own, cookie: m.cookie, site: "admin" })).status).toBe(403);
    expect((await call({ ...own, cookie: m.cookie, site: "root" })).status).toBe(403);
    const owner = await makeStaff(pg.db, "owner", null);
    const admin = await signInStaff(t, owner.email!);
    expect((await call({ ...own, cookie: admin })).status).toBe(401);
  });

  it("refuses another Customer's Vehicle and an unknown Branch", async () => {
    const m = await makeMember();
    const branchId = await makeBranch([["W1", "wash"]]);
    const stranger = await makeCustomer(pg.db);
    const theirs = await makeVehicle(pg.db, stranger.id);
    expect((await call({ branchId, vehicleId: theirs.id, cookie: m.cookie })).status).toBe(404);
    expect((await call({ branchId: crypto.randomUUID(), vehicleId: m.vehicleId, cookie: m.cookie })).status).toBe(404);
  });

  it("lets the owner carry on while someone else's claim on the plate is held, and refuses the claimant", async () => {
    const owner = await makeMember();
    const claimant = await makeMember();
    const branchId = await makeBranch([["W1", "wash"]]);
    await pg.db.insert(s.ownershipTransfer).values({
      vehicleId: owner.vehicleId,
      fromCustomerId: owner.customerId,
      toCustomerId: claimant.customerId,
      status: "held",
    });
    expect((await call({ branchId, vehicleId: owner.vehicleId, cookie: owner.cookie })).status).toBeLessThan(300);
    const res = await call({ branchId, vehicleId: owner.vehicleId, cookie: claimant.cookie });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { type: string }).type).toBe("/problems/vehicle-held");
  });

  it("lets a Staff member book their own car as a Customer", async () => {
    const staff = await makeStaff(pg.db, "front_desk", await makeBranch([["W1", "wash"]]));
    const { cookie, me } = await signInByOtp(t, pg.db, staff.phone!);
    const car = await makeVehicle(pg.db, me.customerId!);
    const branchId = await makeBranch([["W1", "wash"]]);
    expect((await call({ branchId, vehicleId: car.id, cookie })).status).toBeLessThan(300);
  });
});

describe("invalid input", () => {
  const status = async (res: Response | Promise<Response>) => (await res).status;

  it("is refused by the shared schemas before anything is read", async () => {
    const m = await makeMember();
    const branchId = await makeBranch([["W1", "wash"]]);
    const v = m.vehicleId;
    const wash = SERVICE.premium_car_wash!;
    const get = (path: string, q: string) => t.get("club", `/api/club/booking/${path}?${q}`, { cookie: m.cookie });
    const ok = `branchId=${branchId}&vehicleId=${v}`;

    expect(await status(get("options", `branchId=nope&vehicleId=${v}`))).toBe(400);
    expect(await status(get("options", `${ok}&extra=1`))).toBe(400);
    expect(await status(get("availability", `${ok}&serviceIds=${wash}&date=2026-13-40`))).toBe(400);
    expect(await status(get("availability", `${ok}&serviceIds=${wash}&date=14/12/2026`))).toBe(400);
    expect(await status(get("availability", `${ok}&serviceIds=&date=2026-12-14`))).toBe(400);
    expect(await status(get("availability", `${ok}&date=2026-12-14`))).toBe(400);
    expect(await status(get("availability", `${ok}&serviceIds=${wash}&serviceIds=${wash}&date=2026-12-14`))).toBe(400);
    expect(await status(get("availability", `${ok}&serviceIds=${wash}&date=2026-12-14&extra=1`))).toBe(400);

    const body = { branchId, vehicleId: v, serviceIds: [wash], start: myt("2026-12-14 09:00") };
    const post = (b: unknown) => t.post("club", "/api/club/bookings", { body: b, cookie: m.cookie });
    // a client never sends a price: the server prices every line
    expect(await status(post({ ...body, priceSen: 1 }))).toBe(400);
    expect(await status(post({ ...body, serviceIds: [] }))).toBe(400);
    expect(await status(post({ ...body, serviceIds: ["not-a-uuid"] }))).toBe(400);
    expect(await status(post({ ...body, start: "tomorrow" }))).toBe(400);
    expect(await status(post({ ...body, start: "2026-12-14T09:00:00" }))).toBe(400);
    expect(await status(post({ ...body, vehicleId: undefined }))).toBe(400);
    expect(await status(post(body))).toBe(201);
  });
});

const bayOf = async (res: Response) => {
  expect(res.status).toBe(201);
  return ((await res.json()) as { bay: { code: string } }).bay.code;
};

describe("choosing the Bay", () => {
  it("puts a wash in a General Bay only once no Wash Bay is free", async () => {
    const branch = await makeBranch([
      ["G1", "general"],
      ["W1", "wash"],
    ]);
    const [a, b, c] = await Promise.all([makeMember(), makeMember(), makeMember()]);
    const at = myt("2026-12-12 10:30");
    expect(await bayOf(await book(a, branch, ["premium_car_wash"], at))).toBe("W1");
    expect(await bayOf(await book(b, branch, ["premium_car_wash"], at))).toBe("G1");

    const res = await book(c, branch, ["premium_car_wash"], at);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      type: "/problems/just-taken",
      nextStarts: [myt("2026-12-12 11:00"), myt("2026-12-12 11:30"), myt("2026-12-12 12:00")],
    });
  });

  it("lets lighter work take a heavier Bay, lightest type first, never the reverse", async () => {
    const m = await makeMember();
    const washOnly = await makeBranch([["W1", "wash"]]);
    expect(await startsOf(await availability(m, washOnly, ["basic_polish"], "2026-12-14"))).toEqual([]);

    const generalOnly = await makeBranch([["G1", "general"]]);
    expect(await bayOf(await book(m, generalOnly, ["premium_car_wash"], myt("2026-12-14 09:00")))).toBe("G1");

    const filmAndGeneral = await makeBranch([
      ["F1", "film"],
      ["G1", "general"],
    ]);
    const other = await makeMember();
    const at = myt("2026-12-14 09:00");
    expect(await bayOf(await book(m, filmAndGeneral, ["basic_polish"], at))).toBe("G1");
    expect(await bayOf(await book(other, filmAndGeneral, ["basic_polish"], at))).toBe("F1");
  });

  it("puts a wash with a General Service in a General Bay", async () => {
    const m = await makeMember();
    const branch = await makeBranch([
      ["W1", "wash"],
      ["G1", "general"],
    ]);
    const res = await availability(m, branch, ["premium_car_wash", "quick_detail"], "2026-12-14");
    expect(((await res.json()) as { bayType: string }).bayType).toBe("general");
    expect(await bayOf(await book(m, branch, ["premium_car_wash", "quick_detail"], myt("2026-12-14 09:00")))).toBe(
      "G1",
    );
  });
});

describe("two Customers racing for the last free Bay", () => {
  const blockedQueries = async () =>
    (
      await pg.owner.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      )
    ).rows[0]!.n;

  // a gate holding the Vehicle's row lock stops a hold at its insert, after it has checked the Bay is free
  async function gate(vehicleId: string) {
    const client = await pg.owner.connect();
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM vehicle WHERE id = $1 FOR UPDATE", [vehicleId]);
    return {
      async open() {
        await client.query("COMMIT");
      },
      close() {
        client.release(true);
      },
    };
  }

  it("gives it to exactly one; the other hears it was just taken, with the next three free starts", async () => {
    const branch = await makeBranch([["W1", "wash"]]);
    const [a, b] = await Promise.all([makeMember(), makeMember()]);
    const at = myt("2026-12-14 09:00");
    const gates = [await gate(a.vehicleId), await gate(b.vehicleId)];
    try {
      const first = book(a, branch, ["premium_car_wash"], at);
      const second = book(b, branch, ["premium_car_wash"], at);
      await vi.waitFor(async () => expect(await blockedQueries()).toBe(2), { timeout: 10_000, interval: 20 });

      await gates[0]!.open();
      expect(await bayOf(await first)).toBe("W1");
      // b saw W1 free too, so only the exclusion constraint stops it now
      await gates[1]!.open();
      const loser = await second;
      expect(loser.status).toBe(409);
      expect(await loser.json()).toMatchObject({
        type: "/problems/just-taken",
        nextStarts: [myt("2026-12-14 09:30"), myt("2026-12-14 10:00"), myt("2026-12-14 10:30")],
      });
    } finally {
      for (const g of gates) g.close();
    }

    const claims = await pg.owner.query(
      "SELECT 1 FROM bay_claim c JOIN bay ON bay.id = c.bay_id WHERE bay.branch_id = $1",
      [branch],
    );
    expect(claims.rowCount).toBe(1);
  });
});
