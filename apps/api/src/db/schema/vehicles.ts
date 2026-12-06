import { sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { boolean, check, date, index, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";
import { id, timestamps, tstz } from "./columns.js";
import { sizeClass, transferStatus } from "./enums.js";
import { job } from "./jobs.js";
import { customer } from "./people.js";
import { carSale } from "./showroom.js";

export const vehicle = pgTable(
  "vehicle",
  {
    id: id(),
    ownerCustomerId: uuid().references(() => customer.id),
    plate: text(),
    // what check-in search matches on: upper case, letters and digits only
    plateNormalised: text().generatedAlwaysAs(
      (): SQL => sql`upper(regexp_replace(${vehicle.plate}, '[^A-Za-z0-9]', '', 'g'))`,
    ),
    make: text(),
    model: text(),
    colour: text(),
    year: smallint(),
    sizeClass: sizeClass().notNull(),
    isStock: boolean().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.ownerCustomerId),
    index().on(t.plateNormalised),
    // Wheelersgate Stock has no owner yet
    check("vehicle_stock_owner", sql`${t.isStock} = (${t.ownerCustomerId} IS NULL)`),
  ],
);

export const ownershipTransfer = pgTable(
  "ownership_transfer",
  {
    id: id(),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    fromCustomerId: uuid().references(() => customer.id),
    toCustomerId: uuid()
      .notNull()
      .references(() => customer.id),
    status: transferStatus().notNull(),
    carSaleId: uuid().references(() => carSale.id),
    confirmedByLoginId: uuid(),
    confirmedAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.vehicleId),
    index().on(t.fromCustomerId),
    index().on(t.toCustomerId),
    index().on(t.status),
    index().on(t.carSaleId),
  ],
);

export const warranty = pgTable(
  "warranty",
  {
    id: id(),
    vehicleId: uuid()
      .notNull()
      .references(() => vehicle.id),
    jobId: uuid().references(() => job.id),
    product: text().notNull(),
    coverage: text().notNull(),
    startsOn: date().notNull(),
    endsOn: date().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.vehicleId), index().on(t.jobId)],
);

export const careReminder = pgTable(
  "care_reminder",
  {
    vehicleId: uuid()
      .primaryKey()
      .references(() => vehicle.id),
    dueOn: date().notNull(),
    lastSentAt: tstz(),
    paused: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [index().on(t.dueOn)],
);
