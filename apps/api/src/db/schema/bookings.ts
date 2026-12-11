import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { boundedRange, bytea, created, id, notNegative, positive, timestamps, tstz, tstzrange } from "./columns.js";
import {
  bookingKind,
  bookingSource,
  bookingStatus,
  depositOutcome,
  quotationRequestStatus,
  quotationStatus,
  sizeClass,
  termsChannel,
  walkInStatus,
} from "./enums.js";
import { job } from "./jobs.js";
import { bay, branch, service } from "./org.js";
import { customer } from "./people.js";
import { vehicle } from "./vehicles.js";

export const bookingTermsVersion = pgTable(
  "booking_terms_version",
  {
    id: id(),
    version: integer().notNull().unique(),
    body: jsonb().notNull(),
    cutoffHours: integer().notNull().default(24),
    depositRule: jsonb().notNull(),
    publishedAt: tstz().notNull(),
    ...created,
  },
  (t) => [index().on(t.publishedAt)],
);

export const termsAcceptance = pgTable(
  "terms_acceptance",
  {
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    termsVersionId: uuid()
      .notNull()
      .references(() => bookingTermsVersion.id),
    acceptedAt: tstz().notNull(),
    channel: termsChannel().notNull(),
    recordedByLoginId: uuid(),
    ...created,
  },
  (t) => [primaryKey({ columns: [t.customerId, t.termsVersionId] }), index().on(t.termsVersionId)],
);

export const quotationRequest = pgTable(
  "quotation_request",
  {
    id: id(),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    coverage: text().notNull(),
    // null on requests made before the Customer picked one
    serviceId: uuid().references(() => service.id),
    status: quotationRequestStatus().notNull(),
    // the latest Inspection Visit; another can be booked if it was missed or cancelled
    inspectionBookingId: uuid().references((): AnyPgColumn => booking.id),
    ...timestamps,
  },
  (t) => [
    index().on(t.branchId),
    index().on(t.customerId),
    index().on(t.vehicleId),
    index().on(t.serviceId),
    index().on(t.status),
    index().on(t.inspectionBookingId),
  ],
);

export const quotation = pgTable(
  "quotation",
  {
    id: id(),
    requestId: uuid()
      .notNull()
      .references(() => quotationRequest.id),
    revision: smallint().notNull(),
    replacesQuotationId: uuid().references((): AnyPgColumn => quotation.id),
    issuedByLoginId: uuid().notNull(),
    // no Tier discount on Quotations
    totalSen: integer().notNull(),
    daysNeeded: smallint().notNull(),
    expiresAt: tstz().notNull(),
    status: quotationStatus().notNull(),
    ...timestamps,
  },
  (t) => [
    unique("quotation_request_revision").on(t.requestId, t.revision),
    index().on(t.replacesQuotationId),
    index().on(t.expiresAt),
    index().on(t.status),
    notNegative("quotation_total", t.totalSen),
    positive("quotation_days", t.daysNeeded),
  ],
);

export const quotationLine = pgTable(
  "quotation_line",
  {
    id: id(),
    quotationId: uuid()
      .notNull()
      .references(() => quotation.id),
    description: jsonb().notNull(),
    serviceId: uuid(),
    priceSen: integer().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.quotationId), notNegative("quotation_line_price", t.priceSen)],
);

export const booking = pgTable(
  "booking",
  {
    id: id(),
    code: text().notNull().unique(),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    bayId: uuid()
      .notNull()
      .references(() => bay.id),
    timeRange: tstzrange().notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    kind: bookingKind().notNull(),
    status: bookingStatus().notNull(),
    holdExpiresAt: tstz(),
    sizeClass: sizeClass().notNull(),
    termsVersionId: uuid().references(() => bookingTermsVersion.id),
    quotationId: uuid().references(() => quotation.id),
    depositRequiredSen: integer().notNull(),
    depositOutcome: depositOutcome(),
    source: bookingSource().notNull(),
    createdByLoginId: uuid().notNull(),
    qrTokenHash: bytea().notNull().unique("booking_qr_token_hash"),
    // bumped to revoke the check-in QR
    qrVersion: integer().notNull().default(0),
    // the overrunning Job it couldn't be moved away from
    clashJobId: uuid().references((): AnyPgColumn => job.id),
    // Front Desk took back a no-show, so the sweep leaves it alone
    noShowUndoneAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index("booking_board").on(t.branchId, t.status, sql`lower(${t.timeRange})`),
    index()
      .on(t.holdExpiresAt)
      .where(sql`${t.status} = 'tentative'`),
    index().using("gist", t.timeRange),
    index().on(t.status),
    index().on(t.bayId),
    index().on(t.customerId),
    index().on(t.vehicleId),
    index().on(t.termsVersionId),
    index().on(t.quotationId),
    index().on(t.clashJobId),
    boundedRange("booking_time_range", t.timeRange),
    notNegative("booking_deposit", t.depositRequiredSen),
    // kept after the Booking moves on, as history
    check("booking_tentative_hold", sql`${t.status} <> 'tentative' OR ${t.holdExpiresAt} IS NOT NULL`),
  ],
);

export const bookingLine = pgTable(
  "booking_line",
  {
    id: id(),
    bookingId: uuid()
      .notNull()
      .references(() => booking.id),
    seq: smallint().notNull(),
    serviceId: uuid().references(() => service.id),
    quotationLineId: uuid().references(() => quotationLine.id),
    priceSen: integer().notNull(),
    durationMin: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    unique("booking_line_booking_seq").on(t.bookingId, t.seq),
    index().on(t.serviceId),
    index().on(t.quotationLineId),
    notNegative("booking_line_price", t.priceSen),
    positive("booking_line_duration", t.durationMin),
  ],
);

// Bookings and Jobs both write their Bay time here; the no-overlap rule is in migration 0004
export const bayClaim = pgTable(
  "bay_claim",
  {
    id: id(),
    bayId: uuid()
      .notNull()
      .references(() => bay.id),
    timeRange: tstzrange().notNull(),
    bookingId: uuid()
      .unique("bay_claim_booking")
      .references(() => booking.id),
    jobId: uuid()
      .unique("bay_claim_job")
      .references(() => job.id),
    ...timestamps,
  },
  (t) => [
    check("bay_claim_one_owner", sql`num_nonnulls(${t.bookingId}, ${t.jobId}) = 1`),
    boundedRange("bay_claim_time_range", t.timeRange),
  ],
);

export const walkInEntry = pgTable(
  "walk_in_entry",
  {
    id: id(),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    customerId: uuid()
      .notNull()
      .references(() => customer.id),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    serviceIds: uuid().array().notNull(),
    position: integer().notNull(),
    status: walkInStatus().notNull(),
    estimatedStart: tstz(),
    // read at the counter, for the Job
    mileageKm: integer(),
    jobId: uuid().references(() => job.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("walk_in_waiting_position")
      .on(t.branchId, t.position)
      .where(sql`${t.status} = 'waiting'`),
    index().on(t.branchId, t.status),
    index().on(t.status),
    index().on(t.customerId),
    index().on(t.vehicleId),
    index().on(t.jobId),
    notNegative("walk_in_mileage", t.mileageKm),
  ],
);
