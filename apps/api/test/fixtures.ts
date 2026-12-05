import { v7 as uuid } from "uuid";
import type { Db } from "../src/db/client.js";
import * as s from "../src/db/schema/index.js";

let n = 0;
const next = () => ++n;
const pad = (i: number, len: number) => String(i).padStart(len, "0");

// fake numbers only, +60 11-0000 xxxx
export const fakePhone = (i = next()) => `+60110000${pad(i, 4)}`;

export const slot = (from: string, to: string, day = "2026-12-12") => `[${day} ${from}+08,${day} ${to}+08)`;

// whatever the database says no with: pg code and constraint name
export async function refusal(work: Promise<unknown>): Promise<{ code: string; constraint?: string }> {
  try {
    await work;
  } catch (e) {
    const err = ((e as { cause?: unknown }).cause ?? e) as { code: string; constraint?: string };
    return { code: err.code, ...(err.constraint ? { constraint: err.constraint } : {}) };
  }
  throw new Error("expected the database to refuse this");
}

export async function makeOrg(db: Db) {
  const i = next();
  const [company] = await db
    .insert(s.company)
    .values({ code: `co_${i}`, legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
    .returning();
  const [branch] = await db
    .insert(s.branch)
    .values({
      companyId: company!.id,
      code: `br${i}`,
      name: { en: "Cheras" },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm: true,
    })
    .returning();
  const bays = await db
    .insert(s.bay)
    .values([
      { branchId: branch!.id, code: "G1", type: "general", active: true },
      { branchId: branch!.id, code: "G2", type: "general", active: true },
    ])
    .returning();
  return { company: company!, branch: branch!, bayA: bays[0]!, bayB: bays[1]! };
}

export async function makeCustomer(db: Db, over: Partial<typeof s.customer.$inferInsert> = {}) {
  const i = next();
  const [row] = await db
    .insert(s.customer)
    .values({
      phone: fakePhone(i),
      name: "Ahmad Test",
      messageLanguage: "en",
      tier: "silver",
      referralCode: `RC${pad(i, 6)}`,
      ...over,
    })
    .returning();
  return row!;
}

export async function makeVehicle(db: Db, customerId: string) {
  const [row] = await db
    .insert(s.vehicle)
    .values({ ownerCustomerId: customerId, plate: "WXY 1234", sizeClass: "M", isStock: false })
    .returning();
  return row!;
}

export async function makeBooking(db: Db, org: Awaited<ReturnType<typeof makeOrg>>) {
  const customer = await makeCustomer(db);
  const vehicle = await makeVehicle(db, customer.id);
  const [row] = await db
    .insert(s.booking)
    .values({
      code: `B${pad(next(), 6)}`,
      branchId: org.branch.id,
      bayId: org.bayA.id,
      timeRange: slot("09:00", "10:00"),
      customerId: customer.id,
      vehicleId: vehicle.id,
      kind: "service",
      status: "confirmed",
      sizeClass: "M",
      depositRequiredSen: 0,
      source: "staff",
      createdByLoginId: uuid(),
      qrTokenHash: Buffer.from(uuid()),
    })
    .returning();
  return row!;
}

export async function makeJob(db: Db, org: Awaited<ReturnType<typeof makeOrg>>) {
  const customer = await makeCustomer(db);
  const vehicle = await makeVehicle(db, customer.id);
  const [row] = await db
    .insert(s.job)
    .values({
      code: `J${pad(next(), 6)}`,
      branchId: org.branch.id,
      bayId: org.bayA.id,
      customerId: customer.id,
      vehicleId: vehicle.id,
      step: "checked_in",
      sizeClass: "M",
      mileageKm: 42000,
      occupiedRange: slot("09:00", "10:00"),
    })
    .returning();
  return row!;
}

export async function makeCarSale(db: Db) {
  const buyer = await makeCustomer(db);
  const [stock] = await db.insert(s.vehicle).values({ sizeClass: "M", isStock: true, plate: "VAB 777" }).returning();
  const [listing] = await db
    .insert(s.listing)
    .values({
      vehicleId: stock!.id,
      priceSen: 8_500_000,
      description: { en: "One owner" },
      body: "Sedan",
      transmission: "Auto",
      mileageKm: 30000,
      status: "sold",
      published: false,
    })
    .returning();
  const [sale] = await db
    .insert(s.carSale)
    .values({
      listingId: listing!.id,
      buyerCustomerId: buyer.id,
      priceSen: 8_500_000,
      pointsDiscount: 0,
      netSen: 8_500_000,
      pointsEarned: 850,
      soldByLoginId: uuid(),
      soldAt: new Date("2026-12-12T03:00:00Z"),
      status: "completed",
    })
    .returning();
  return sale!;
}

export const sourceKey = () => `test:${uuid()}`;
