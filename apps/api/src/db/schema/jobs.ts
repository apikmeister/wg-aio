import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, smallint, text, unique, uuid } from "drizzle-orm/pg-core";
import { boundedRange, created, id, notNegative, positive, timestamps, tstz, tstzrange } from "./columns.js";
import {
  agreedWorkApproval,
  agreedWorkStatus,
  jobEventKind,
  jobStep,
  photoPurpose,
  sizeClass,
  uploadStatus,
} from "./enums.js";
import { booking } from "./bookings.js";
import { bay, branch } from "./org.js";
import { customer, login } from "./people.js";
import { vehicle } from "./vehicles.js";

export const job = pgTable(
  "job",
  {
    id: id(),
    code: text().notNull().unique(),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    bayId: uuid()
      .notNull()
      .references(() => bay.id),
    // null for a Walk-in
    bookingId: uuid()
      .unique("job_booking")
      .references(() => booking.id),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    step: jobStep().notNull(),
    sizeClass: sizeClass().notNull(),
    mileageKm: integer().notNull(),
    damageNotes: text(),
    assignedDetailerId: uuid().references(() => login.id),
    occupiedRange: tstzrange().notNull(),
    collectedAt: tstz(),
    // the Tier discount kept from the first checkout or balance payment on
    tierDiscountPct: smallint(),
    ...timestamps,
  },
  (t) => [
    check("job_tier_discount_pct", sql`${t.tierDiscountPct} BETWEEN 0 AND 100`),
    index().on(t.branchId, t.step),
    index().on(t.assignedDetailerId, t.step),
    index().on(t.customerId, t.collectedAt.desc()),
    index().on(t.step),
    index().on(t.collectedAt),
    index().on(t.bayId),
    index("job_customer_newest").on(t.customerId, sql`lower(${t.occupiedRange}) DESC`, t.id.desc().nullsFirst()),
    index("job_vehicle_newest").on(t.vehicleId, sql`lower(${t.occupiedRange}) DESC`, t.id.desc().nullsFirst()),
    index().using("gist", t.occupiedRange),
    boundedRange("job_occupied_range", t.occupiedRange),
    notNegative("job_mileage", t.mileageKm),
  ],
);

export const agreedWork = pgTable(
  "agreed_work",
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => job.id),
    version: smallint().notNull(),
    status: agreedWorkStatus().notNull(),
    // before the Tier discount
    totalSen: integer().notNull(),
    approval: agreedWorkApproval(),
    decidedAt: tstz(),
    ...timestamps,
  },
  (t) => [unique("agreed_work_job_version").on(t.jobId, t.version), notNegative("agreed_work_total", t.totalSen)],
);

export const agreedWorkLine = pgTable(
  "agreed_work_line",
  {
    id: id(),
    agreedWorkId: uuid()
      .notNull()
      .references(() => agreedWork.id),
    serviceId: uuid(),
    quotationLineId: uuid(),
    customDescription: text(),
    priceSen: integer().notNull(),
    durationMin: integer().notNull(),
    tierDiscountable: boolean().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.agreedWorkId),
    notNegative("agreed_work_line_price", t.priceSen),
    // custom lines can take no Bay time
    notNegative("agreed_work_line_duration", t.durationMin),
    // only catalogue Services get the Tier discount
    check("agreed_work_line_discountable", sql`NOT ${t.tierDiscountable} OR ${t.serviceId} IS NOT NULL`),
  ],
);

export const jobEvent = pgTable(
  "job_event",
  {
    id: id(),
    jobId: uuid()
      .notNull()
      .references(() => job.id),
    kind: jobEventKind().notNull(),
    // null when a due job did it
    byLoginId: uuid(),
    at: tstz().notNull(),
    data: jsonb(),
    ...created,
  },
  (t) => [index().on(t.jobId, t.at)],
);

// owner_id is a Job, Quotation Request or Listing, so no foreign key
export const photo = pgTable(
  "photo",
  {
    id: id(),
    purpose: photoPurpose().notNull(),
    ownerId: uuid().notNull(),
    objectKey: text().notNull().unique("photo_object_key"),
    width: integer().notNull(),
    height: integer().notNull(),
    uploadedByLoginId: uuid().notNull(),
    ...created,
  },
  (t) => [index().on(t.ownerId)],
);

export const upload = pgTable(
  "upload",
  {
    id: id(),
    purpose: photoPurpose().notNull(),
    ownerId: uuid().notNull(),
    maxBytes: integer().notNull(),
    status: uploadStatus().notNull(),
    expiresAt: tstz().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.ownerId), positive("upload_max_bytes", t.maxBytes)],
);
