import { eq } from "drizzle-orm";
import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, DAY, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeBranch, makeCustomer, makeVehicle } from "./fixtures.js";

const pg = useDb();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg);

type Step = (typeof s.job.$inferInsert)["step"];
type Item = {
  id: string;
  code: string;
  step: string;
  start: string;
  end: string;
  bay: { id: string; code: string };
  vehicle: { make: string | null; model: string | null; plate: string | null };
  customer: { firstName: string; name: string | null };
  detailer: { id: string; name: string } | null;
};
type Today = { date: string; counts: Record<string, number>; jobs: Item[] };
type Page = { jobs: Item[]; nextCursor: string | null };

type Who = { id: string; cookie: string };
const staff = {} as Record<
  "desk" | "manager" | "owner" | "otherDesk" | "detailer" | "secondDetailer" | "sales" | "ownDesk",
  Who
>;
let branchId: string;
let otherBranchId: string;
let bayIds: Record<string, string>;
const j = {} as Record<"j1" | "j2" | "j3" | "j4" | "j5" | "j6" | "j7" | "j8" | "k1", typeof s.job.$inferSelect>;

const myt = (day: string, time: string) => `${day}T${time}:00+08:00`;

async function jobAt(opts: {
  branch: string;
  day: string;
  hours: [string, string];
  step: Step;
  detailerId?: string | null;
  customerId?: string;
}) {
  const customerId = opts.customerId ?? (await makeCustomer(pg.db, { name: "Ahmad Rizal" })).id;
  const vehicle = await makeVehicle(pg.db, customerId, { plate: "WXY 8812", make: "Honda", model: "Civic FE" });
  const [row] = await pg.db
    .insert(s.job)
    .values({
      code: `J${uuid().slice(-8).toUpperCase()}`,
      branchId: opts.branch,
      bayId: bayIds[opts.branch]!,
      customerId,
      vehicleId: vehicle.id,
      step: opts.step,
      sizeClass: "M",
      mileageKm: 42000,
      assignedDetailerId: opts.detailerId ?? null,
      occupiedRange: `[${myt(opts.day, opts.hours[0])},${myt(opts.day, opts.hours[1])})`,
      collectedAt: opts.step === "collected" ? new Date(myt(opts.day, opts.hours[1])) : null,
    })
    .returning();
  return row!;
}

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  const main = await makeBranch(pg.db, company!.id);
  const other = await makeBranch(pg.db, company!.id);
  branchId = main.branch.id;
  otherBranchId = other.branch.id;
  bayIds = { [branchId]: main.bays[0]!.id, [otherBranchId]: other.bays[0]!.id };

  const signIn = async (...args: Parameters<typeof makeStaff>): Promise<Who> => {
    const row = await makeStaff(...args);
    return { id: row.id, cookie: await signInStaff(t, row.email!) };
  };
  staff.desk = await signIn(pg.db, "front_desk", branchId);
  staff.manager = await signIn(pg.db, "branch_manager", branchId);
  staff.owner = await signIn(pg.db, "owner", null);
  staff.otherDesk = await signIn(pg.db, "front_desk", otherBranchId);
  staff.detailer = await signIn(pg.db, "detailer", branchId);
  staff.secondDetailer = await signIn(pg.db, "detailer", branchId);
  staff.sales = await signIn(pg.db, "sales", null);
  const own = await makeCustomer(pg.db, { name: "Nurul Own" });
  staff.ownDesk = await signIn(pg.db, "front_desk", branchId, { customerId: own.id, phone: own.phone });

  const at = (day: string, hours: [string, string], step: Step, more: Partial<Parameters<typeof jobAt>[0]> = {}) =>
    jobAt({ branch: branchId, day, hours, step, ...more });
  j.j1 = await at("2026-12-12", ["09:00", "11:00"], "in_progress", { detailerId: staff.detailer.id });
  j.j2 = await at("2026-12-12", ["08:00", "09:00"], "checked_in", {
    customerId: (await makeCustomer(pg.db, { name: "Siti Aminah" })).id,
  });
  j.j3 = await at("2026-12-12", ["13:00", "15:00"], "qc", { detailerId: staff.secondDetailer.id });
  j.j4 = await at("2026-12-12", ["10:00", "12:00"], "cancelled");
  j.j5 = await at("2026-12-13", ["10:00", "12:00"], "checked_in");
  j.j6 = await at("2026-12-11", ["10:00", "12:00"], "collected");
  j.j7 = await at("2026-11-30", ["10:00", "12:00"], "collected", { detailerId: staff.detailer.id });
  j.j8 = await at("2026-12-12", ["15:00", "16:00"], "ready", { customerId: own.id });
  j.k1 = await jobAt({ branch: otherBranchId, day: "2026-12-12", hours: ["09:00", "10:00"], step: "in_progress" });
});

const ids = (jobs: Item[]) => jobs.map((x) => x.id);
const today = (who: { cookie?: string | undefined }, query: string, site: "admin" | "club" = "admin") =>
  t.get(site, `/api/admin/today?${query}`, { cookie: who.cookie });
const todayOf = async (who: Who, query = `branchId=${branchId}`) => {
  const res = await today(who, query);
  expect(res.status).toBe(200);
  return (await res.json()) as Today;
};
const list = (who: { cookie?: string | undefined }, query: string, site: "admin" | "club" = "admin") =>
  t.get(site, `/api/admin/jobs?${query}`, { cookie: who.cookie });
const listOf = async (who: Who, query = `branchId=${branchId}`) => {
  const res = await list(who, query);
  expect(res.status).toBe(200);
  return (await res.json()) as Page;
};

describe("GET /api/admin/today", () => {
  it("lists the Branch's Jobs whose Bay time falls today, by start, with counts per step", async () => {
    const shown = await todayOf(staff.desk);
    expect(shown.date).toBe("2026-12-12");
    expect(ids(shown.jobs)).toEqual([j.j2.id, j.j1.id, j.j3.id, j.j8.id]);
    expect(shown.counts).toEqual({ checked_in: 1, in_progress: 1, qc: 1, ready: 1, collected: 0 });
    expect(shown.jobs[1]).toEqual({
      id: j.j1.id,
      code: j.j1.code,
      step: "in_progress",
      start: myt("2026-12-12", "09:00"),
      end: myt("2026-12-12", "11:00"),
      bay: { id: j.j1.bayId, code: "G1" },
      vehicle: { make: "Honda", model: "Civic FE", plate: "WXY 8812" },
      customer: { firstName: "Ahmad", name: "Ahmad Rizal" },
      detailer: { id: staff.detailer.id, name: expect.any(String) },
      openProblem: false,
    });
    expect(await todayOf(staff.manager)).toEqual(shown);
  });

  it("filters by step and keeps the counts for every step", async () => {
    const shown = await todayOf(staff.desk, `branchId=${branchId}&step=qc`);
    expect(ids(shown.jobs)).toEqual([j.j3.id]);
    expect(shown.counts).toEqual({ checked_in: 1, in_progress: 1, qc: 1, ready: 1, collected: 0 });
  });

  it("never sends a phone number", async () => {
    const res = await today(staff.desk, `branchId=${branchId}`);
    const body = await res.text();
    expect(body).not.toMatch(/phone|\+60/i);
  });

  it("lets the Owner pick any Branch", async () => {
    expect(ids((await todayOf(staff.owner, `branchId=${otherBranchId}`)).jobs)).toEqual([j.k1.id]);
    expect(ids((await todayOf(staff.owner)).jobs)).toEqual([j.j2.id, j.j1.id, j.j3.id, j.j8.id]);
  });

  it("gives a Detailer only their own Jobs, with the Customer's first name", async () => {
    const shown = await todayOf(staff.detailer);
    expect(ids(shown.jobs)).toEqual([j.j1.id]);
    expect(shown.jobs[0]!.customer).toEqual({ firstName: "Ahmad", name: null });
    expect(shown.counts).toEqual({ checked_in: 0, in_progress: 1, qc: 0, ready: 0, collected: 0 });
  });

  it("leaves out the actor's own linked Customer's Jobs", async () => {
    const shown = await todayOf(staff.ownDesk);
    expect(ids(shown.jobs)).toEqual([j.j2.id, j.j1.id, j.j3.id]);
    expect(shown.counts.ready).toBe(0);
  });

  it("is refused to Sales and to another Branch's staff", async () => {
    for (const who of [staff.sales, staff.otherDesk]) {
      const res = await today(who, `branchId=${branchId}`);
      expect(res.status).toBe(403);
    }
    expect((await today(staff.detailer, `branchId=${otherBranchId}`)).status).toBe(403);
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const member = await signInByOtp(t, pg.db);
    expect((await today({}, `branchId=${branchId}`)).status).toBe(401);
    expect((await today(member, `branchId=${branchId}`)).status).toBe(401);
    expect((await today(staff.desk, `branchId=${branchId}`, "club")).status).toBe(403);
  });

  it("gives the Owner a 404 for a Branch that isn't there", async () => {
    expect((await today(staff.owner, `branchId=${uuid()}`)).status).toBe(404);
  });

  it("rejects invalid input", async () => {
    for (const query of [
      "",
      "branchId=nope",
      `branchId=${branchId}&step=cancelled`,
      `branchId=${branchId}&step=done`,
      `branchId=${branchId}&date=2026-12-12`,
    ]) {
      expect((await today(staff.desk, query)).status, query).toBe(400);
    }
  });

  it("follows the Demo Clock's day", async () => {
    await pg.owner.query(
      "INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET clock_offset_ms = $1",
      [DAY],
    );
    try {
      const shown = await todayOf(staff.desk);
      expect(shown.date).toBe("2026-12-13");
      expect(ids(shown.jobs)).toEqual([j.j5.id]);
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = 0 WHERE id = 1");
    }
  });
});

describe("GET /api/admin/jobs", () => {
  const all = () => [j.j5, j.j8, j.j3, j.j4, j.j1, j.j2, j.j6, j.j7].map((x) => x.id);

  it("lists every Job at the Branch, latest start first, cancelled and collected included", async () => {
    const page = await listOf(staff.desk);
    expect(ids(page.jobs)).toEqual(all());
    expect(page.nextCursor).toBeNull();
    expect(page.jobs.find((x) => x.id === j.j6.id)).toMatchObject({
      step: "collected",
      customer: { firstName: "Ahmad", name: "Ahmad Rizal" },
      detailer: null,
    });
    expect(await listOf(staff.manager)).toEqual(page);
  });

  it("filters by step and by the MYT day each Job starts on", async () => {
    const q = (extra: string) => listOf(staff.desk, `branchId=${branchId}&${extra}`).then((p) => ids(p.jobs));
    expect(await q("step=collected")).toEqual([j.j6.id, j.j7.id]);
    expect(await q("from=2026-12-12&to=2026-12-12")).toEqual([j.j8.id, j.j3.id, j.j4.id, j.j1.id, j.j2.id]);
    expect(await q("from=2026-12-11")).toEqual(all().slice(0, 7));
    expect(await q("to=2026-12-11")).toEqual([j.j6.id, j.j7.id]);
    expect(await q("step=checked_in&from=2026-12-12")).toEqual([j.j5.id, j.j2.id]);
  });

  it("pages through with a cursor, never repeating or skipping a Job", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `branchId=${branchId}&limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page = await listOf(staff.desk, query);
      expect(page.jobs.length).toBeLessThanOrEqual(3);
      seen.push(...ids(page.jobs));
      cursor = page.nextCursor;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(all());
  });

  it("keeps the filters while paging", async () => {
    const first = await listOf(staff.desk, `branchId=${branchId}&step=collected&limit=1`);
    expect(ids(first.jobs)).toEqual([j.j6.id]);
    const next = await listOf(
      staff.desk,
      `branchId=${branchId}&step=collected&limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`,
    );
    expect(ids(next.jobs)).toEqual([j.j7.id]);
    expect(next.nextCursor).toBeNull();
  });

  it("gives a Detailer only their own Jobs, with the Customer's first name", async () => {
    const page = await listOf(staff.detailer);
    expect(ids(page.jobs)).toEqual([j.j1.id, j.j7.id]);
    expect(page.jobs.map((x) => x.customer)).toEqual([
      { firstName: "Ahmad", name: null },
      { firstName: "Ahmad", name: null },
    ]);
  });

  it("leaves out the actor's own linked Customer's Jobs, even across pages", async () => {
    const page = await listOf(staff.ownDesk, `branchId=${branchId}&limit=2`);
    expect(ids(page.jobs)).toEqual([j.j5.id, j.j3.id]);
    const rest = await listOf(staff.ownDesk, `branchId=${branchId}&cursor=${encodeURIComponent(page.nextCursor!)}`);
    expect([...ids(page.jobs), ...ids(rest.jobs)]).toEqual(all().filter((id) => id !== j.j8.id));
  });

  it("lets the Owner pick any Branch, and never mixes in another Branch's Jobs", async () => {
    expect(ids((await listOf(staff.owner, `branchId=${otherBranchId}`)).jobs)).toEqual([j.k1.id]);
    expect(ids((await listOf(staff.owner)).jobs)).toEqual(all());
    expect((await list(staff.owner, `branchId=${uuid()}`)).status).toBe(404);
  });

  it("is refused to Sales and to another Branch's staff", async () => {
    expect((await list(staff.sales, `branchId=${branchId}`)).status).toBe(403);
    expect((await list(staff.otherDesk, `branchId=${branchId}`)).status).toBe(403);
    expect((await list(staff.detailer, `branchId=${otherBranchId}`)).status).toBe(403);
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const member = await signInByOtp(t, pg.db);
    expect((await list({}, `branchId=${branchId}`)).status).toBe(401);
    expect((await list(member, `branchId=${branchId}`)).status).toBe(401);
    expect((await list(staff.desk, `branchId=${branchId}`, "club")).status).toBe(403);
  });

  it("rejects invalid input", async () => {
    for (const query of [
      "",
      "branchId=nope",
      `branchId=${branchId}&step=done`,
      `branchId=${branchId}&from=12-12-2026`,
      `branchId=${branchId}&from=2026-12-13&to=2026-12-12`,
      `branchId=${branchId}&limit=0`,
      `branchId=${branchId}&limit=101`,
      `branchId=${branchId}&limit=many`,
      `branchId=${branchId}&cursor=not-a-cursor`,
      `branchId=${branchId}&customerId=${uuid()}`,
    ]) {
      expect((await list(staff.desk, query)).status, query).toBe(400);
    }
  });
});

// after the plain list's tests, so these Jobs stay out of theirs
describe("searching GET /api/admin/jobs", () => {
  const found = {} as Record<"civic" | "myvi" | "vios", typeof s.job.$inferSelect>;
  let kelvinPhone: string;

  beforeAll(async () => {
    const kelvin = await makeCustomer(pg.db, { name: "Kelvin Tan Qj" });
    const mei = await makeCustomer(pg.db, { name: "Mei Ling Qj" });
    kelvinPhone = kelvin.phone;
    const at = async (customerId: string, plate: string, day: string, step: Step) => {
      const row = await jobAt({ branch: branchId, day, hours: ["10:00", "11:00"], step, customerId });
      await pg.db.update(s.vehicle).set({ plate }).where(eq(s.vehicle.id, row.vehicleId));
      return row;
    };
    found.civic = await at(kelvin.id, "VKT 3301", "2026-12-01", "collected");
    found.myvi = await at(kelvin.id, "BNM 4402", "2026-12-03", "checked_in");
    found.vios = await at(mei.id, "VKT 9900", "2026-12-02", "collected");
  });

  const search = (q: string, extra = "", who: Who = staff.desk) =>
    listOf(who, `branchId=${branchId}&q=${encodeURIComponent(q)}${extra}`).then((p) => ids(p.jobs));

  it("finds Jobs by part of the Customer's name, their phone, or the start of the plate", async () => {
    expect(await search("kelvin tan")).toEqual([found.myvi.id, found.civic.id]);
    expect(await search(kelvinPhone)).toEqual([found.myvi.id, found.civic.id]);
    expect(await search(`011-0000 ${kelvinPhone.slice(-4)}`)).toEqual([found.myvi.id, found.civic.id]);
    expect(await search("vkt")).toEqual([found.vios.id, found.civic.id]);
    expect(await search("vkt3301")).toEqual([found.civic.id]);
    expect(await search("Nobody Qzzzz")).toEqual([]);
  });

  it("keeps the step and date filters, and pages through the matches", async () => {
    expect(await search("kelvin", "&step=collected")).toEqual([found.civic.id]);
    expect(await search("vkt", "&from=2026-12-02&to=2026-12-02")).toEqual([found.vios.id]);
    const first = await listOf(staff.desk, `branchId=${branchId}&q=vkt&limit=1`);
    expect(ids(first.jobs)).toEqual([found.vios.id]);
    const next = await listOf(
      staff.desk,
      `branchId=${branchId}&q=vkt&limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`,
    );
    expect(ids(next.jobs)).toEqual([found.civic.id]);
    expect(next.nextCursor).toBeNull();
  });

  it("lets the Owner search any Branch, and never finds another Branch's Jobs", async () => {
    expect(await search("kelvin", "", staff.owner)).toEqual([found.myvi.id, found.civic.id]);
    expect((await listOf(staff.owner, `branchId=${otherBranchId}&q=kelvin`)).jobs).toEqual([]);
  });

  it("never finds the actor's own linked Customer", async () => {
    expect(await search("nurul own")).toEqual([j.j8.id]);
    expect(await search("nurul own", "", staff.ownDesk)).toEqual([]);
  });

  it("is refused to Detailers, Sales and another Branch's staff", async () => {
    for (const who of [staff.detailer, staff.sales, staff.otherDesk]) {
      expect((await list(who, `branchId=${branchId}&q=kelvin`)).status).toBe(403);
    }
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const member = await signInByOtp(t, pg.db);
    expect((await list({}, `branchId=${branchId}&q=kelvin`)).status).toBe(401);
    expect((await list(member, `branchId=${branchId}&q=kelvin`)).status).toBe(401);
    expect((await list(staff.desk, `branchId=${branchId}&q=kelvin`, "club")).status).toBe(403);
  });

  it("rejects a search too short or too long", async () => {
    for (const q of ["", "a", "  a  ", "x".repeat(101)]) {
      expect((await list(staff.desk, `branchId=${branchId}&q=${encodeURIComponent(q)}`)).status, q).toBe(400);
    }
  });
});
