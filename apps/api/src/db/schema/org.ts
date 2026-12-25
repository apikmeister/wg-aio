import { sql } from "drizzle-orm";
import type { CompanyCode } from "@wg/contract";
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { created, e164, id, notNegative, positive, timestamps } from "./columns.js";
import { bayType, closedDateKind, servicePricing, sizeClass } from "./enums.js";

export const company = pgTable(
  "company",
  {
    id: id(),
    code: text().$type<CompanyCode>().notNull().unique(),
    legalName: text().notNull(),
    displayName: text().notNull(),
    // where buyers reach a Company that sells to the public itself, like the showroom
    phone: text(),
    address: jsonb(),
    mapUrl: text(),
    // where a car's monthly estimate starts: flat rate in basis points, down payment and years
    loanRateBp: smallint().notNull().default(300),
    loanDownPct: smallint().notNull().default(10),
    loanYears: smallint().notNull().default(9),
    ...timestamps,
  },
  (t) => [e164("company_phone_e164", t.phone)],
);

export const branch = pgTable(
  "branch",
  {
    id: id(),
    companyId: uuid()
      .notNull()
      .references(() => company.id),
    code: text().notNull().unique(),
    name: jsonb().notNull(),
    address: jsonb().notNull(),
    phone: text().notNull(),
    appointmentRecommended: boolean().notNull(),
    doesFilm: boolean().notNull(),
    mapUrl: text(),
    ...timestamps,
  },
  (t) => [index().on(t.companyId), e164("branch_phone_e164", t.phone)],
);

export const branchHours = pgTable(
  "branch_hours",
  {
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    weekday: smallint().notNull(),
    opensAt: time(),
    closesAt: time(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.weekday] }),
    check("branch_hours_weekday", sql`${t.weekday} BETWEEN 0 AND 6`),
    // both null = closed that day
    check(
      "branch_hours_open_close",
      sql`(${t.opensAt} IS NULL AND ${t.closesAt} IS NULL) OR (${t.opensAt} < ${t.closesAt})`,
    ),
  ],
);

export const closedDate = pgTable(
  "closed_date",
  {
    id: id(),
    branchId: uuid().references(() => branch.id),
    date: date().notNull(),
    kind: closedDateKind().notNull(),
    reason: jsonb().notNull(),
    ...timestamps,
  },
  (t) => [
    unique("closed_date_branch_date").on(t.branchId, t.date).nullsNotDistinct(),
    index().on(t.date),
    // no Branch = every Branch; a state holiday names the Branches it closes
    check("closed_date_branch_needs_branch", sql`${t.kind} <> 'branch' OR ${t.branchId} IS NOT NULL`),
  ],
);

export const bay = pgTable(
  "bay",
  {
    id: id(),
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    code: text().notNull(),
    type: bayType().notNull(),
    active: boolean().notNull(),
    ...timestamps,
  },
  (t) => [unique("bay_branch_code").on(t.branchId, t.code)],
);

export const service = pgTable(
  "service",
  {
    id: id(),
    code: text().notNull().unique(),
    name: jsonb().notNull(),
    bayType: bayType().notNull(),
    pricing: servicePricing().notNull(),
    isAddon: boolean().notNull(),
    requiresAnyOf: uuid().array(),
    family: text(),
    isWash: boolean().notNull(),
    startsCareReminder: boolean().notNull(),
    givesWarranty: boolean().notNull(),
    bookableOnline: boolean().notNull(),
    // the published "from" price of a Service priced by Quotation
    fromSen: integer(),
    sort: smallint().notNull(),
    ...timestamps,
  },
  (t) => [positive("service_from_price", t.fromSen)],
);

export const serviceRate = pgTable(
  "service_rate",
  {
    serviceId: uuid()
      .notNull()
      .references(() => service.id),
    sizeClass: sizeClass().notNull(),
    priceSen: integer().notNull(),
    durationMin: integer().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ columns: [t.serviceId, t.sizeClass] }),
    notNegative("service_rate_price", t.priceSen),
    positive("service_rate_duration", t.durationMin),
  ],
);

export const branchService = pgTable(
  "branch_service",
  {
    branchId: uuid()
      .notNull()
      .references(() => branch.id),
    serviceId: uuid()
      .notNull()
      .references(() => service.id),
    ...created,
  },
  (t) => [primaryKey({ columns: [t.branchId, t.serviceId] }), index().on(t.serviceId)],
);
