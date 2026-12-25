import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, pgTable, smallint, text, uuid } from "drizzle-orm/pg-core";
import { e164, id, notNegative, spendSteps, timestamps, tstz } from "./columns.js";
import type { CarFeature } from "@wg/contract";
import {
  carBody,
  carCondition,
  carSaleStatus,
  drive,
  enquiryStatus,
  fuel,
  gearbox,
  listingStatus,
  serviceHistory,
} from "./enums.js";
import { customer } from "./people.js";
import { vehicle } from "./vehicles.js";

export const listing = pgTable(
  "listing",
  {
    id: id(),
    vehicleId: uuid()
      .notNull()
      .unique("listing_vehicle")
      .references(() => vehicle.id),
    priceSen: integer().notNull(),
    description: jsonb().notNull(),
    body: carBody().notNull(),
    transmission: gearbox().notNull(),
    mileageKm: integer().notNull(),
    variant: text(),
    condition: carCondition().notNull().default("used"),
    registeredYear: smallint(),
    engineCc: integer(),
    powerHp: smallint(),
    fuel: fuel(),
    gears: smallint(),
    drive: drive(),
    seats: smallint(),
    doors: smallint(),
    owners: smallint(),
    serviceHistory: serviceHistory(),
    warrantyUntil: date({ mode: "string" }),
    importCountry: text(),
    auctionGrade: text(),
    features: text()
      .array()
      .$type<CarFeature[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    featuresOther: jsonb(),
    status: listingStatus().notNull(),
    published: boolean().notNull(),
    // first time it went on the public site, for "New arrival"
    listedAt: tstz(),
    // the price before the latest cut, for "Price dropped"
    wasPriceSen: integer(),
    priceCutAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.status),
    notNegative("listing_price", t.priceSen),
    notNegative("listing_mileage", t.mileageKm),
    check("listing_price_cut", sql`(${t.wasPriceSen} IS NULL) = (${t.priceCutAt} IS NULL)`),
    // where a car came from and its auction grade only mean something for a recond import
    check(
      "listing_recond_only",
      sql`${t.condition} = 'recond' OR (${t.importCountry} IS NULL AND ${t.auctionGrade} IS NULL)`,
    ),
  ],
);

export const enquiry = pgTable(
  "enquiry",
  {
    id: id(),
    listingId: uuid()
      .notNull()
      .references(() => listing.id),
    name: text().notNull(),
    phone: text().notNull(),
    wantsTestDrive: boolean().notNull(),
    customerId: uuid(),
    status: enquiryStatus().notNull(),
    ...timestamps,
  },
  (t) => [index().on(t.listingId), e164("enquiry_phone_e164", t.phone)],
);

export const carSale = pgTable(
  "car_sale",
  {
    id: id(),
    listingId: uuid()
      .notNull()
      .unique("car_sale_listing")
      .references(() => listing.id),
    buyerCustomerId: uuid()
      .notNull()
      .references(() => customer.id),
    priceSen: integer().notNull(),
    pointsDiscount: integer().notNull(),
    voucherId: uuid(),
    netSen: integer().notNull(),
    pointsEarned: integer().notNull(),
    soldByLoginId: uuid().notNull(),
    soldAt: tstz().notNull(),
    status: carSaleStatus().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.buyerCustomerId),
    index().on(t.soldByLoginId, t.soldAt.desc()),
    notNegative("car_sale_price", t.priceSen),
    notNegative("car_sale_net", t.netSen),
    notNegative("car_sale_points_earned", t.pointsEarned),
    check("car_sale_points_discount", sql`${t.pointsDiscount} = 0 OR (${spendSteps(t.pointsDiscount)})`),
  ],
);
