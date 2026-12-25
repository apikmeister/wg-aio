import { v7 as uuid } from "uuid";
import type { CompanyCode } from "@wg/contract";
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
    // tests need more Companies than the real two
    .values({ code: `co_${i}` as CompanyCode, legalName: "WG Detailing Sdn Bhd", displayName: "WG Detailing" })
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

export type Org = Awaited<ReturnType<typeof makeOrg>>;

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

export async function makeVehicle(db: Db, customerId: string, over: Partial<typeof s.vehicle.$inferInsert> = {}) {
  const [row] = await db
    .insert(s.vehicle)
    .values({ ownerCustomerId: customerId, plate: "WXY 1234", sizeClass: "M", isStock: false, ...over })
    .returning();
  return row!;
}

// a Branch open 08:00-18:00 every day, with the given number of General Bays
export async function makeBranch(db: Db, companyId: string, bayCount = 2) {
  const i = next();
  const [branch] = await db
    .insert(s.branch)
    .values({
      companyId,
      code: `br${i}`,
      name: { en: `Branch ${i}` },
      address: { en: "Jalan Test" },
      phone: fakePhone(),
      appointmentRecommended: false,
      doesFilm: false,
    })
    .returning();
  await db
    .insert(s.branchHours)
    .values(
      [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ branchId: branch!.id, weekday, opensAt: "08:00", closesAt: "18:00" })),
    );
  const bays = await db
    .insert(s.bay)
    .values(
      Array.from({ length: bayCount }, (_, b) => ({
        branchId: branch!.id,
        code: `G${b + 1}`,
        type: "general" as const,
        active: true,
      })),
    )
    .returning();
  return { branch: branch!, bays };
}

export async function makeBooking(db: Db, org: Org) {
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

export async function makeJob(db: Db, org: Org) {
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
      body: "sedan",
      transmission: "automatic",
      mileageKm: 30000,
      status: "sold",
      published: true,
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

// what the web is told to refresh when the public Listings change
export const LISTINGS_TAGS = ["listings:en", "listings:ms", "listings:zh-CN"];

type ListingStatus = (typeof s.listing.$inferInsert)["status"];

// made-up Stock, written straight in
export async function makeListing(db: Db, over: { priceSen?: number; status?: ListingStatus; model?: string } = {}) {
  const [car] = await db
    .insert(s.vehicle)
    .values({
      make: "Mercedes-Benz",
      model: over.model ?? "C200 Avantgarde",
      year: 2021,
      colour: "Obsidian Black",
      sizeClass: "M",
      isStock: true,
    })
    .returning();
  const [row] = await db
    .insert(s.listing)
    .values({
      vehicleId: car!.id,
      priceSen: over.priceSen ?? 16_880_000,
      description: { en: "2021 Mercedes-Benz C200 Avantgarde, Obsidian Black, 38,000 km." },
      body: "sedan",
      transmission: "automatic",
      mileageKm: 38000,
      status: over.status ?? "available",
      published: true,
    })
    .returning();
  return row!;
}
