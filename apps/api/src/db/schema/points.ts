import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, smallint, text, uuid } from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { bytea, created, id, notNegative, positive, spendSteps, timestamps, tstz } from "./columns.js";
import {
  adjustmentCategory,
  adjustmentStatus,
  holdStatus,
  lotCategory,
  lotStatus,
  movementCategory,
  movementType,
  referralChannel,
  referralStatus,
  tier,
  tierChangeReason,
  voucherKind,
  voucherStatus,
} from "./enums.js";
import { job } from "./jobs.js";
import { company, service } from "./org.js";
import { customer } from "./people.js";
import { carSale } from "./showroom.js";

export const referral = pgTable(
  "referral",
  {
    id: id(),
    referrerCustomerId: uuid()
      .notNull()
      .references(() => customer.id),
    newCustomerId: uuid()
      .notNull()
      .unique("referral_new_customer")
      .references(() => customer.id),
    capturedVia: referralChannel().notNull(),
    status: referralStatus().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.referrerCustomerId),
    // one phone = one Customer, so different Customers means different phones
    check("referral_not_self", sql`${t.referrerCustomerId} <> ${t.newCustomerId}`),
  ],
);

export const reward = pgTable(
  "reward",
  {
    id: id(),
    companyId: uuid()
      .notNull()
      .references(() => company.id),
    name: jsonb().notNull(),
    description: jsonb().notNull(),
    pointsCost: integer().notNull(),
    voucherValueSen: integer(),
    serviceId: uuid().references(() => service.id),
    active: boolean().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.companyId),
    index().on(t.serviceId),
    positive("reward_points_cost", t.pointsCost),
    check("reward_value_or_service", sql`num_nonnulls(${t.voucherValueSen}, ${t.serviceId}) = 1`),
  ],
);

export const voucher = pgTable(
  "voucher",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    companyId: uuid().notNull(),
    rewardId: uuid().references(() => reward.id),
    kind: voucherKind().notNull(),
    covers: jsonb().notNull(),
    pointsSpent: integer().notNull(),
    tokenHash: bytea().notNull().unique("voucher_token_hash"),
    expiresAt: tstz().notNull(),
    status: voucherStatus().notNull(),
    // one Voucher per Job
    usedOnJobId: uuid().unique("voucher_used_on_job"),
    usedOnCarSaleId: uuid(),
    // the car sale a welcome Voucher came with
    issuedForCarSaleId: uuid().references(() => carSale.id),
    // what it took off the bill when used, so a later void doesn't move it
    usedValueSen: integer(),
    // the one "Voucher expiring" reminder
    remindedAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.customerId, t.status, t.expiresAt),
    index().on(t.rewardId),
    index().on(t.expiresAt),
    index().on(t.issuedForCarSaleId),
    notNegative("voucher_points_spent", t.pointsSpent),
    notNegative("voucher_used_value", t.usedValueSen),
    check(
      "voucher_kind",
      sql`CASE ${t.kind} WHEN 'welcome_ceramic' THEN ${t.rewardId} IS NULL AND ${t.pointsSpent} = 0
        ELSE ${t.rewardId} IS NOT NULL END`,
    ),
    check("voucher_issued_for_sale", sql`${t.issuedForCarSaleId} IS NULL OR ${t.kind} = 'welcome_ceramic'`),
    check(
      "voucher_used_on",
      sql`num_nonnulls(${t.usedOnJobId}, ${t.usedOnCarSaleId}) = CASE WHEN ${t.status} = 'used' THEN 1 ELSE 0 END`,
    ),
  ],
);

export const pointsLot = pgTable(
  "points_lot",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    // the issuing Company
    companyId: uuid()
      .notNull()
      .references(() => company.id),
    category: lotCategory().notNull(),
    amount: integer().notNull(),
    remaining: integer().notNull(),
    earnedAt: tstz().notNull(),
    availableAt: tstz().notNull(),
    expiresAt: tstz().notNull(),
    qualifying: boolean().notNull(),
    status: lotStatus().notNull(),
    jobId: uuid().references(() => job.id),
    carSaleId: uuid().references(() => carSale.id),
    referralId: uuid().references(() => referral.id),
    voucherId: uuid().references(() => voucher.id),
    // the Lot a refund_return or merge_in Lot was made from
    originLotId: uuid().references((): AnyPgColumn => pointsLot.id),
    // the last expiry reminder sent: 30 or 7 days before
    expiryRemindedDays: smallint(),
    sourceKey: text().notNull().unique("points_lot_source_key"),
    ...timestamps,
  },
  (t) => [
    index().on(t.customerId, t.status, t.expiresAt),
    index().on(t.status, t.availableAt),
    index().on(t.companyId, t.status),
    index().on(t.availableAt),
    index().on(t.expiresAt),
    index().on(t.jobId),
    index().on(t.carSaleId),
    index().on(t.referralId),
    index().on(t.voucherId),
    index().on(t.originLotId),
    index("points_lot_qualifying")
      .on(t.customerId, t.earnedAt)
      .where(sql`${t.qualifying}`),
    positive("points_lot_amount", t.amount),
    check("points_lot_remaining", sql`${t.remaining} BETWEEN 0 AND ${t.amount}`),
    check("points_lot_expiry_reminded", sql`${t.expiryRemindedDays} IN (30, 7)`),
  ],
);

// append-only: the app role has INSERT and SELECT only (migration 0004)
export const pointsMovement = pgTable(
  "points_movement",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    type: movementType().notNull(),
    category: movementCategory().notNull(),
    points: integer().notNull(),
    balanceAfter: integer().notNull(),
    // issuing Company for earn, where spent for spend
    companyId: uuid()
      .notNull()
      .references(() => company.id),
    branchId: uuid(),
    // null = the system
    actorLoginId: uuid(),
    approverLoginId: uuid(),
    reason: text(),
    linkedType: text(),
    linkedId: uuid(),
    ipHash: text(),
    device: text(),
    at: tstz().notNull(),
    sourceKey: text().notNull().unique("points_movement_source_key"),
    ...created,
  },
  (t) => [
    index().on(t.customerId, t.at.desc().nullsFirst(), t.id.desc().nullsFirst()),
    index().on(t.type, t.at),
    index().on(t.companyId),
    check("points_movement_points", sql`${t.points} <> 0`),
  ],
);

export const pointsMovementLot = pgTable(
  "points_movement_lot",
  {
    movementId: uuid()
      .notNull()
      .references(() => pointsMovement.id),
    lotId: uuid()
      .notNull()
      .references(() => pointsLot.id),
    points: integer().notNull(),
    ...created,
  },
  (t) => [primaryKey({ columns: [t.movementId, t.lotId] }), index().on(t.lotId)],
);

export const pointsHold = pgTable(
  "points_hold",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    points: integer().notNull(),
    expiresAt: tstz().notNull(),
    status: holdStatus().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.customerId), check("points_hold_steps", spendSteps(t.points))],
);

export const pointsHoldLot = pgTable(
  "points_hold_lot",
  {
    holdId: uuid()
      .notNull()
      .references(() => pointsHold.id),
    lotId: uuid()
      .notNull()
      .references(() => pointsLot.id),
    points: integer().notNull(),
    ...created,
  },
  (t) => [
    primaryKey({ columns: [t.holdId, t.lotId] }),
    index().on(t.lotId),
    positive("points_hold_lot_points", t.points),
  ],
);

export const adjustmentRequest = pgTable(
  "adjustment_request",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    points: integer().notNull(),
    category: adjustmentCategory().notNull(),
    // only the Owner can set true
    qualifying: boolean().notNull(),
    reason: text().notNull(),
    requestedByLoginId: uuid().notNull(),
    status: adjustmentStatus().notNull(),
    decidedByLoginId: uuid(),
    decidedAt: tstz(),
    ...timestamps,
  },
  (t) => [index().on(t.customerId), index().on(t.status), check("adjustment_request_points", sql`${t.points} <> 0`)],
);

export const tierChange = pgTable(
  "tier_change",
  {
    id: id(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    fromTier: tier().notNull(),
    toTier: tier().notNull(),
    reason: tierChangeReason().notNull(),
    at: tstz().notNull(),
    seenAt: tstz(),
    ...timestamps,
  },
  (t) => [index().on(t.customerId)],
);
