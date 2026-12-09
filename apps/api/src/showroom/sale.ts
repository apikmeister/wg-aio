import { and, eq } from "drizzle-orm";
import { v7 } from "uuid";
import type { AuditWriter } from "../audit.js";
import { voucherTokenHash } from "../club/vouchers.js";
import { earnOnCarSale } from "../club/earn.js";
import { lockCustomer } from "../customers.js";
import type { Db } from "../db/client.js";
import {
  carSale,
  customer,
  listing,
  ownershipTransfer,
  payment,
  service,
  vehicle,
  voucher,
} from "../db/schema/index.js";
import { freeLots } from "../jobs/bill.js";
import { Conflict } from "../jobs/change.js";
import type { Acting, Writer } from "../jobs/change.js";
import { pickLots, spendFromLots } from "../club/ledger.js";
import { tellCustomer } from "../messages/customer.js";
import type { Outbox } from "../messages/outbox.js";
import { POINTS_MIN, POINTS_RULE, POINTS_STEP, SEN_PER_POINT, spendableStep } from "../points.js";
import { numberSettings } from "../settings.js";
import { addMonths } from "../time.js";
import { carTitle, carVouchers, companyIdByCode } from "./lookups.js";

type Reader = Pick<Db, "select">;

export type SaleChoice = { listingId: string; buyerCustomerId: string; points: number; voucherId?: string | undefined };
export type CarPayment = { method: "bank_transfer" | "financing" | "card"; amountSen: number; reference: string };

// a missing Listing or buyer is a 404, not a rule
export class SaleNotFound extends Error {}

const SELLABLE = ["available", "reserved"];

// the car priced for this buyer and choice, or the first rule it breaks
export async function priceSale(db: Reader, choice: SaleChoice, now: Date) {
  const [car] = await db
    .select({ listing, vehicle })
    .from(listing)
    .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
    .where(eq(listing.id, choice.listingId));
  const [buyer] = await db.select().from(customer).where(eq(customer.id, choice.buyerCustomerId));
  if (!car || !buyer) throw new SaleNotFound();
  if (!SELLABLE.includes(car.listing.status)) throw new Conflict("listing-not-available");

  const priceSen = car.listing.priceSen;
  let voucherUsed: { id: string; valueSen: number } | null = null;
  if (choice.voucherId) {
    const usable = (await carVouchers(db, buyer.id, now)).find((v) => v.id === choice.voucherId);
    if (!usable) throw new Conflict("voucher-not-usable");
    voucherUsed = { id: usable.id, valueSen: Math.min(usable.valueSen, priceSen) };
  }

  const settings = await numberSettings(db, ["car_discount.cap_sen", "earn.car_rm_per_point"]);
  const capPoints = Math.floor(settings["car_discount.cap_sen"] / SEN_PER_POINT);
  const debt = buyer.pointsBalance < 0;
  const spendable = debt ? 0 : (await freeLots(db, buyer.id, now)).reduce((sum, l) => sum + l.free, 0);
  const leftSen = priceSen - (voucherUsed?.valueSen ?? 0);
  const { points } = choice;
  if (!spendableStep(points)) throw new Conflict("points-steps");
  if (points > capPoints) throw new Conflict("points-over-cap");
  if (points > 0 && debt) throw new Conflict("points-debt");
  if (points > spendable) throw new Conflict("not-enough-points");
  if (points * SEN_PER_POINT > leftSen) throw new Conflict("points-over-bill");

  const most = Math.min(spendable, capPoints, Math.floor(leftSen / SEN_PER_POINT));
  const stepped = most - (most % POINTS_STEP);
  const netSen = leftSen - points * SEN_PER_POINT;
  return {
    car,
    buyer,
    view: {
      listingId: car.listing.id,
      buyerCustomerId: buyer.id,
      priceSen,
      points,
      pointsValueSen: points * SEN_PER_POINT,
      voucher: voucherUsed,
      netSen,
      pointsToEarn: Math.floor(netSen / (settings["earn.car_rm_per_point"] * 100)),
      spendablePoints: spendable,
      maxPoints: stepped >= POINTS_MIN ? stepped : 0,
      pointsRule: POINTS_RULE,
    },
  };
}

export type SaleDeps = { outbox: Outbox; audit: AuditWriter; clubOrigin: string; authSecret: string };
// record is the audit about the buyer
type Selling = SaleChoice & Acting & { payments: CarPayment[] };

// everything in one transaction: the money, the Points both ways, the car changing hands and the welcome
export async function recordSale(tx: Writer, deps: SaleDeps, sale: Selling) {
  const { actorId, now, record } = sale;
  await lockCustomer(tx, sale.buyerCustomerId);
  await tx.select({ id: listing.id }).from(listing).where(eq(listing.id, sale.listingId)).for("update");
  const { car, buyer, view } = await priceSale(tx, sale, now);
  if (sale.payments.reduce((sum, p) => sum + p.amountSen, 0) !== view.netSen) {
    throw new Conflict("payments-mismatch");
  }
  const automotives = await companyIdByCode(tx, "wg_automotives");
  const title = carTitle(car.vehicle);
  const audit = (entry: Parameters<Acting["record"]>[0]) => record(entry, tx);

  const saleId = v7();
  await tx.insert(carSale).values({
    id: saleId,
    listingId: car.listing.id,
    buyerCustomerId: buyer.id,
    priceSen: view.priceSen,
    pointsDiscount: view.points,
    voucherId: view.voucher?.id ?? null,
    netSen: view.netSen,
    pointsEarned: view.pointsToEarn,
    soldByLoginId: actorId,
    soldAt: now,
    status: "completed",
  });
  const paid = await tx
    .insert(payment)
    .values(
      sale.payments.map((p, i) => ({
        carSaleId: saleId,
        companyId: automotives,
        kind: "car_sale" as const,
        channel: "showroom" as const,
        method: p.method,
        amountSen: p.amountSen,
        reference: p.reference,
        status: "succeeded" as const,
        recordedByLoginId: actorId,
        paidAt: now,
        sourceKey: `car_sale:${saleId}:${i + 1}`,
      })),
    )
    .returning();
  await audit({
    action: "car_sale.create",
    targetType: "car_sale",
    targetId: saleId,
    after: {
      listingId: car.listing.id,
      priceSen: view.priceSen,
      points: view.points,
      voucherId: view.voucher?.id ?? null,
      netSen: view.netSen,
    },
  });
  for (const p of paid) {
    await audit({
      action: "payment.create",
      targetType: "payment",
      targetId: p.id,
      after: { kind: "car_sale", channel: "showroom", method: p.method, amountSen: p.amountSen, carSaleId: saleId },
    });
  }

  if (view.points > 0) {
    const taken = await pickLots(tx, buyer.id, view.points, now);
    const spent = await spendFromLots(
      tx,
      {
        customerId: buyer.id,
        category: "car_purchase_discount",
        companyId: automotives,
        branchId: null,
        actorLoginId: actorId,
        linkedType: "car_sale",
        linkedId: saleId,
        at: now,
        sourceKey: `spend:car_sale:${saleId}`,
      },
      taken,
    );
    await audit({
      action: "points.spend",
      targetType: "points_movement",
      targetId: spent.movementId,
      after: { carSaleId: saleId, points: spent.points, balanceAfter: spent.balanceAfter, lots: taken },
    });
  }

  if (view.voucher) {
    const [used] = await tx
      .update(voucher)
      .set({ status: "used", usedOnCarSaleId: saleId, usedValueSen: view.voucher.valueSen })
      .where(and(eq(voucher.id, view.voucher.id), eq(voucher.status, "active")))
      .returning({ id: voucher.id });
    if (!used) throw new Conflict("voucher-not-usable");
    await audit({
      action: "voucher.use",
      targetType: "voucher",
      targetId: view.voucher.id,
      before: { status: "active" },
      after: { status: "used", carSaleId: saleId, valueSen: view.voucher.valueSen },
    });
  }

  await tx.update(listing).set({ status: "sold" }).where(eq(listing.id, car.listing.id));
  const [transfer] = await tx
    .insert(ownershipTransfer)
    .values({
      vehicleId: car.vehicle.id,
      fromCustomerId: null,
      toCustomerId: buyer.id,
      status: "confirmed",
      carSaleId: saleId,
      confirmedByLoginId: actorId,
      confirmedAt: now,
    })
    .returning({ id: ownershipTransfer.id });
  await tx.update(vehicle).set({ ownerCustomerId: buyer.id, isStock: false }).where(eq(vehicle.id, car.vehicle.id));
  await audit({
    action: "ownership.transfer",
    targetType: "ownership_transfer",
    targetId: transfer!.id,
    after: { vehicleId: car.vehicle.id, from: null, to: buyer.id, carSaleId: saleId },
  });

  await tellCustomer(tx, deps.outbox, buyer.id, {
    event: "club.invite",
    template: "clubInvite",
    values: { car: title, link: `${deps.clubOrigin}/sign-in` },
  });
  const pointsAvailableAt = await earnOnCarSale(tx, deps, {
    customerId: buyer.id,
    companyId: automotives,
    carSaleId: saleId,
    points: view.pointsToEarn,
    car: title,
    now,
    actorId,
  });

  const { "voucher.months": months } = await numberSettings(tx, ["voucher.months"]);
  const [coating] = await tx.select({ id: service.id }).from(service).where(eq(service.code, "ceramic_coating"));
  const welcomeId = v7();
  const [welcome] = await tx
    .insert(voucher)
    .values({
      id: welcomeId,
      customerId: buyer.id,
      companyId: await companyIdByCode(tx, "wg_detailing"),
      kind: "welcome_ceramic",
      covers: { serviceId: coating!.id },
      issuedForCarSaleId: saleId,
      pointsSpent: 0,
      tokenHash: voucherTokenHash(deps.authSecret, welcomeId),
      expiresAt: addMonths(now, months),
      status: "active",
    })
    .returning();
  await audit({
    action: "voucher.issue",
    targetType: "voucher",
    targetId: welcome!.id,
    after: { kind: "welcome_ceramic", carSaleId: saleId, expiresAt: welcome!.expiresAt.toISOString() },
  });

  return {
    id: saleId,
    ...view,
    pointsEarned: view.pointsToEarn,
    pointsAvailableAt,
    soldAt: now,
    payments: paid,
    welcomeVoucher: welcome!,
  };
}
