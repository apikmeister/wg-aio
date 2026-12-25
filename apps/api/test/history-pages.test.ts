import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { HISTORY_PAGE } from "@wg/contract";
import type {
  ClubVoucherPage,
  ClubVouchers,
  CustomerJobPage,
  CustomerProfile,
  CustomerVoucherPage,
  GarageJobPage,
  OwnedVehicleDetail,
} from "@wg/contract";
import { json } from "./auth-support.js";
import { billingWorld, myt } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";

const pg = useDb();
const t = gatedApp(pg);
const { staff, makeClubCustomer, makeJob, giveLots, giveVoucher } = billingWorld(pg, t);

const EXTRA_JOBS = 2 * HISTORY_PAGE + 3;

// a Customer whose car has a long history; two of the copies share a start time, so the id breaks the tie
async function longHistory() {
  const m = await makeClubCustomer();
  const first = await makeJob({ customerId: m.customerId, step: "collected" });
  const { rows: cols } = await pg.owner.query<{ c: string }>(
    `SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) AS c FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'job' AND is_generated = 'NEVER' AND is_identity = 'NO'`,
  );
  const back = (end: string) => `${end}(occupied_range) - make_interval(days => g - (g = 2)::int)`;
  // one statement, so the temp table stays on one connection
  await pg.owner.query(`
    CREATE TEMP TABLE history AS SELECT job.*, g FROM job, generate_series(1, ${EXTRA_JOBS}) g WHERE id = '${first.id}';
    UPDATE history SET id = gen_random_uuid(), code = 'H' || g || substr(md5(random()::text), 1, 8), booking_id = NULL,
      occupied_range = tstzrange(${back("lower")}, ${back("upper")}), collected_at = collected_at - make_interval(days => g);
    INSERT INTO job (${cols[0]!.c}) SELECT ${cols[0]!.c} FROM history;
    DROP TABLE history;`);
  const { rows } = await pg.owner.query<{ id: string }>(
    "SELECT id FROM job WHERE vehicle_id = $1 ORDER BY lower(occupied_range) DESC, id DESC",
    [first.vehicleId],
  );
  return { m, vehicleId: first.vehicleId, newestFirst: rows.map((r) => r.id) };
}

// follows the cursors to the end, gathering every id
async function allPages<P extends { nextCursor: string | null }>(
  first: string | null,
  get: (cursor: string) => Response | Promise<Response>,
  idsOf: (page: P) => string[],
) {
  const ids: string[] = [];
  let pages = 0;
  for (let cursor = first; cursor; pages++) {
    const res = await get(cursor);
    expect(res.status).toBe(200);
    const page = await json<P>(res);
    expect(idsOf(page).length).toBeLessThanOrEqual(HISTORY_PAGE);
    ids.push(...idsOf(page));
    cursor = page.nextCursor;
  }
  return { ids, pages };
}

describe("a car's Job history in the Member App", () => {
  it("comes a page at a time, latest first, every Job once", async () => {
    const { m, vehicleId, newestFirst } = await longHistory();
    const res = await t.get("club", `/api/club/vehicles/${vehicleId}`, { cookie: m.cookie });
    const detail = await json<z.infer<typeof OwnedVehicleDetail>>(res);
    expect(detail.jobs.map((j) => j.id)).toEqual(newestFirst.slice(0, HISTORY_PAGE));
    expect(detail.jobsNextCursor).toEqual(expect.any(String));

    const rest = await allPages<z.infer<typeof GarageJobPage>>(
      detail.jobsNextCursor,
      (cursor) => t.get("club", `/api/club/vehicles/${vehicleId}/jobs?cursor=${cursor}`, { cookie: m.cookie }),
      (p) => p.jobs.map((j) => j.id),
    );
    expect([...detail.jobs.map((j) => j.id), ...rest.ids]).toEqual(newestFirst);
    expect(rest.pages).toBe(2);
  });

  it("has no cursor when it all fits", async () => {
    const m = await makeClubCustomer();
    const job = await makeJob({ customerId: m.customerId, step: "collected" });
    const res = await t.get("club", `/api/club/vehicles/${job.vehicleId}`, { cookie: m.cookie });
    expect(await json(res)).toMatchObject({ jobs: [{ id: job.id }], jobsNextCursor: null });
  });

  it("gives older Jobs only to the car's owner, and refuses a cursor it didn't make", async () => {
    const { m, vehicleId } = await longHistory();
    const other = await makeClubCustomer();
    const detail = await json<z.infer<typeof OwnedVehicleDetail>>(
      await t.get("club", `/api/club/vehicles/${vehicleId}`, { cookie: m.cookie }),
    );
    const older = `/api/club/vehicles/${vehicleId}/jobs?cursor=${detail.jobsNextCursor}`;
    expect((await t.get("club", older, { cookie: other.cookie })).status).toBe(404);
    expect((await t.get("club", older, { cookie: staff.owner.cookie })).status).not.toBe(200);
    const junk = `/api/club/vehicles/${vehicleId}/jobs?cursor=${Buffer.from("x").toString("base64url")}`;
    expect((await t.get("club", junk, { cookie: m.cookie })).status).toBe(400);
  });
});

describe("a Customer's profile at the counter", () => {
  it("lists the latest Jobs with a cursor for the rest, which pages through every Branch's", async () => {
    const { m, newestFirst } = await longHistory();
    const p = await json<z.infer<typeof CustomerProfile>>(
      await t.get("admin", `/api/admin/customers/${m.customerId}`, { cookie: staff.desk.cookie }),
    );
    expect(p.jobs.map((j) => j.id)).toEqual(newestFirst.slice(0, HISTORY_PAGE));
    const rest = await allPages<z.infer<typeof CustomerJobPage>>(
      p.jobsNextCursor,
      (cursor) =>
        t.get("admin", `/api/admin/customers/${m.customerId}/jobs?cursor=${cursor}`, { cookie: staff.desk.cookie }),
      (page) => page.jobs.map((j) => j.id),
    );
    expect([...p.jobs.map((j) => j.id), ...rest.ids]).toEqual(newestFirst);
  });

  it("shows only the open Points Lots", async () => {
    const m = await makeClubCustomer();
    const [open, closed] = await giveLots(m.customerId, [
      { points: 500, expires: "2028-01-03" },
      { points: 300, expires: "2027-06-01" },
    ]);
    await pg.owner.query("UPDATE points_lot SET status = 'closed', remaining = 0 WHERE id = $1", [closed]);
    const p = await json<z.infer<typeof CustomerProfile>>(
      await t.get("admin", `/api/admin/customers/${m.customerId}`, { cookie: staff.desk.cookie }),
    );
    expect(p.points.lots.map((l) => l.id)).toEqual([open]);
  });

  it("lists every usable Voucher, then the latest past ones a page at a time", async () => {
    const { m, usable, pastNewestFirst } = await manyVouchers();
    const p = await json<z.infer<typeof CustomerProfile>>(
      await t.get("admin", `/api/admin/customers/${m.customerId}`, { cookie: staff.desk.cookie }),
    );
    expect(p.vouchers.map((v) => v.id)).toEqual([...usable, ...pastNewestFirst.slice(0, HISTORY_PAGE)]);
    const rest = await allPages<z.infer<typeof CustomerVoucherPage>>(
      p.pastVouchersNextCursor,
      (cursor) =>
        t.get("admin", `/api/admin/customers/${m.customerId}/vouchers/past?cursor=${cursor}`, {
          cookie: staff.desk.cookie,
        }),
      (page) => page.vouchers.map((v) => v.id),
    );
    expect(rest.ids).toEqual(pastNewestFirst.slice(HISTORY_PAGE));
  });
});

// two usable, one active but already past its expiry, and a long tail of expired and cancelled ones
async function manyVouchers() {
  const m = await makeClubCustomer();
  const later = await giveVoucher(m.customerId, {
    covers: { valueSen: 2000 },
    expiresAt: new Date(myt("2027-06-01 12:00")),
  });
  const sooner = await giveVoucher(m.customerId, {
    covers: { valueSen: 2000 },
    expiresAt: new Date(myt("2027-02-01 12:00")),
  });
  const lapsed = await giveVoucher(m.customerId, {
    covers: { valueSen: 2000 },
    expiresAt: new Date(myt("2026-12-01 12:00")),
  });
  const past = [lapsed];
  for (let i = 0; i < HISTORY_PAGE + 4; i++) {
    past.push(
      await giveVoucher(m.customerId, {
        covers: { valueSen: 2000 },
        status: i % 3 ? "expired" : "cancelled",
        expiresAt: new Date(myt(`2026-${String(1 + (i % 11)).padStart(2, "0")}-0${1 + (i % 7)} 12:00`)),
      }),
    );
  }
  const pastNewestFirst = past
    .sort((a, b) => b.expiresAt.getTime() - a.expiresAt.getTime() || b.id.localeCompare(a.id))
    .map((v) => v.id);
  return { m, usable: [sooner.id, later.id], pastNewestFirst };
}

describe("the Member's Voucher wallet", () => {
  it("holds every usable Voucher and the latest past ones, with a cursor for the rest", async () => {
    const { m, usable, pastNewestFirst } = await manyVouchers();
    const wallet = await json<z.infer<typeof ClubVouchers>>(
      await t.get("club", "/api/club/vouchers", { cookie: m.cookie }),
    );
    expect(wallet.vouchers.map((v) => v.id)).toEqual([...usable, ...pastNewestFirst.slice(0, HISTORY_PAGE)]);
    expect(wallet.vouchers.filter((v) => v.qrSvg).map((v) => v.id)).toEqual(usable);
    const rest = await allPages<z.infer<typeof ClubVoucherPage>>(
      wallet.pastNextCursor,
      (cursor) => t.get("club", `/api/club/vouchers/past?cursor=${cursor}`, { cookie: m.cookie }),
      (page) => page.vouchers.map((v) => v.id),
    );
    expect(rest.ids).toEqual(pastNewestFirst.slice(HISTORY_PAGE));
  });

  it("only ever pages the signed-in Member's own Vouchers", async () => {
    const { m } = await manyVouchers();
    const other = await makeClubCustomer();
    const wallet = await json<z.infer<typeof ClubVouchers>>(
      await t.get("club", "/api/club/vouchers", { cookie: m.cookie }),
    );
    const theirs = await t.get("club", `/api/club/vouchers/past?cursor=${wallet.pastNextCursor}`, {
      cookie: other.cookie,
    });
    expect(await json(theirs)).toEqual({ vouchers: [], nextCursor: null });
  });
});
