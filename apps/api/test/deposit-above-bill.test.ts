import { and, eq } from "drizzle-orm";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import * as s from "../src/db/schema/index.js";
import { authApp, json, makeStaff, myt, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { makeBranch, makeVehicle } from "./fixtures.js";
import { postToBucket, useStorage } from "./storage.js";

const pg = useDb();
const bucket = useStorage();
// the clock reads Sat 12 Dec 2026, 08:00 MYT
const t = authApp(pg, {}, () => ({ storage: bucket.storage }));

const TODAY = "2026-12-12";
const TERMS_VERSION = 1;
const PIN = "111111";
const DEPOSIT = 10000;
const POLISH = 42000;
const WASH = 2300;

type Job = { id: string; step: string; agreedWork: { status: string; approval: string | null; totalSen: number } };
type Bill = {
  bill: { afterDiscountSen: number; depositPaidSen: number; amountDueSen: number };
  leftToPaySen: number;
  payments: { id: string; kind: string }[];
};
type Member = { cookie: string; customerId: string };

let branchId: string;
const SERVICE = {} as Record<"polish" | "wash", string>;
const staff = {} as Record<"desk" | "manager" | "detailer", { id: string; cookie: string }>;

beforeAll(async () => {
  const [company] = await pg.db
    .insert(s.company)
    .values({ code: "wg_detailing", legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  branchId = (await makeBranch(pg.db, company!.id, 10)).branch.id;
  await pg.db.insert(s.bay).values({ branchId, code: "W1", type: "wash", active: true });

  // the seeded catalogue's Size Class S prices
  for (const [code, name, bayType, priceSen, durationMin] of [
    ["polish", "Fine Polish", "general", POLISH, 360],
    ["wash", "Premium Car Wash", "wash", WASH, 30],
  ] as const) {
    const [row] = await pg.db
      .insert(s.service)
      .values({
        code,
        name: { en: name },
        bayType,
        pricing: "size_class",
        isAddon: false,
        isWash: bayType === "wash",
        startsCareReminder: false,
        givesWarranty: false,
        bookableOnline: true,
        sort: 1,
      })
      .returning();
    SERVICE[code] = row!.id;
    await pg.db.insert(s.serviceRate).values({ serviceId: row!.id, sizeClass: "S", priceSen, durationMin });
    await pg.db.insert(s.branchService).values({ branchId, serviceId: row!.id });
  }
  await pg.db.insert(s.bookingTermsVersion).values({
    version: TERMS_VERSION,
    body: { en: "Terms" },
    depositRule: { refundBeforeCutoff: true },
    publishedAt: new Date("2026-06-01T01:00:00Z"),
  });

  for (const [key, role] of [
    ["desk", "front_desk"],
    ["manager", "branch_manager"],
    ["detailer", "detailer"],
  ] as const) {
    const row = await makeStaff(pg.db, role, branchId, { pinHash: await hashPassword(PIN) });
    staff[key] = { id: row.id, cookie: await signInStaff(t, row.email!) };
  }
});

const admin = (path: string, body?: unknown, who = staff.desk) =>
  t.post("admin", `/api/admin/${path}`, { cookie: who.cookie, body });

async function ok<T>(res: Response | Promise<Response>, status = 200) {
  const done = await res;
  const body = await json<T>(done);
  expect(done.status, JSON.stringify(body)).toBe(status);
  return body;
}

async function addPhoto(jobId: string, purpose: "job_before" | "job_after") {
  const file = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#36c" } })
    .jpeg()
    .toBuffer();
  const presigned = await ok<{ uploadId: string; url: string; fields: Record<string, string> }>(
    admin("uploads", { purpose, ownerId: jobId, contentType: "image/jpeg", bytes: file.length }, staff.manager),
    201,
  );
  expect((await postToBucket(presigned, file)).status).toBe(204);
  await ok(admin(`uploads/${presigned.uploadId}/complete`, undefined, staff.manager), 201);
}

// a Fine Polish booked online for a small car, its RM100 Deposit paid by FPX, then checked in with a before photo
async function checkedIn() {
  const { cookie, me } = await signInByOtp(t, pg.db);
  const m: Member = { cookie, customerId: me.customerId! };
  const vehicle = await makeVehicle(pg.db, m.customerId, { sizeClass: "S" });
  const booked = await ok<{ id: string; checkoutId: string }>(
    t.post("club", "/api/club/bookings", {
      cookie,
      body: {
        branchId,
        vehicleId: vehicle.id,
        serviceIds: [SERVICE.polish],
        start: myt(`${TODAY} 11:00`),
        acceptTermsVersion: TERMS_VERSION,
      },
    }),
    201,
  );
  await ok(
    t.post("club", `/api/club/checkouts/${booked.checkoutId}/simulate`, {
      cookie,
      body: { method: "fpx", outcome: "success" },
    }),
  );
  const job = await ok<Job>(admin(`bookings/${booked.id}/check-in`, { mileageKm: 42000 }), 201);
  expect(job.agreedWork).toMatchObject({ status: "proposed", totalSen: POLISH });
  await addPhoto(job.id, "job_before");
  return { m, id: job.id };
}

const editTo = (id: string, serviceId: string) =>
  t.put("admin", `/api/admin/jobs/${id}/agreed-work`, { cookie: staff.desk.cookie, body: { lines: [{ serviceId }] } });
const send = (id: string) => admin(`jobs/${id}/agreed-work/send`, { mode: "send_to_customer" });
const billOf = (id: string) => ok<Bill>(t.get("admin", `/api/admin/jobs/${id}/bill`, { cookie: staff.desk.cookie }));

// assigned, worked on and passed at QC
async function finish(id: string) {
  await ok(admin(`jobs/${id}/assign`, { detailerLoginId: staff.detailer.id }));
  await ok(admin(`jobs/${id}/advance`, undefined, staff.detailer));
  await addPhoto(id, "job_after");
  expect((await ok<Job>(admin(`jobs/${id}/qc`, { result: "pass" }, staff.manager))).step).toBe("ready");
}

// the same car cut down to a RM23 wash at check-in
async function cutDownToWash() {
  const { id } = await checkedIn();
  await ok(editTo(id, SERVICE.wash));
  await ok(send(id));
  const [agreed] = await pg.db
    .select()
    .from(s.agreedWork)
    .where(and(eq(s.agreedWork.jobId, id), eq(s.agreedWork.status, "agreed")));
  expect(agreed).toMatchObject({ totalSen: WASH, approval: "price_down" });
  await finish(id);
  return { id };
}

describe("a bill that drops below the Deposit", () => {
  it("control: the Fine Polish as booked is paid and collected along the same path", async () => {
    const { id } = await checkedIn();
    await ok(send(id));
    await finish(id);
    const { leftToPaySen } = await billOf(id);
    expect(leftToPaySen).toBe(POLISH - DEPOSIT);
    const payments = [{ method: "duitnow_qr", amountSen: leftToPaySen }];
    await ok(admin(`jobs/${id}/counter-checkout`, { points: 0, payments }), 201);
    expect((await ok<Job>(admin(`jobs/${id}/collect`))).step).toBe("collected");
  });

  it("hands the car over with nothing left to pay, then lets the rest be refunded", async () => {
    const { id } = await cutDownToWash();
    const { bill, leftToPaySen } = await billOf(id);
    expect(bill).toMatchObject({ afterDiscountSen: WASH, depositPaidSen: DEPOSIT, amountDueSen: 0 });
    expect(leftToPaySen).toBe(0);
    const read = () =>
      ok<{ step: string; overpaidSen: number }>(
        t.get("admin", `/api/admin/jobs/${id}`, { cookie: staff.manager.cookie }),
      );
    expect(await read()).toMatchObject({ step: "ready", overpaidSen: DEPOSIT - WASH });

    expect((await ok<Job>(admin(`jobs/${id}/collect`))).step).toBe("collected");
    expect(await read()).toMatchObject({ step: "collected", overpaidSen: DEPOSIT - WASH });
    const raised = await admin(
      "refund-requests",
      { jobId: id, amountSen: DEPOSIT - WASH, reason: "Paid more than the bill" },
      staff.manager,
    );
    expect(raised.status).toBe(201);
  });
});
