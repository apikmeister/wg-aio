import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { e164, id, notNegative, timestamps, tstz } from "./columns.js";
import { carSaleStatus, enquiryStatus, listingStatus } from "./enums.js";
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
    body: text().notNull(),
    transmission: text().notNull(),
    mileageKm: integer().notNull(),
    status: listingStatus().notNull(),
    published: boolean().notNull(),
    ...timestamps,
  },
  (t) => [
    index().on(t.status),
    notNegative("listing_price", t.priceSen),
    notNegative("listing_mileage", t.mileageKm),
    // a draft never shows on the public site
    check("listing_draft_unpublished", sql`${t.status} <> 'draft' OR NOT ${t.published}`),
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
    // 0, or steps of 20 from 100
    check(
      "car_sale_points_discount",
      sql`${t.pointsDiscount} = 0 OR (${t.pointsDiscount} >= 100 AND ${t.pointsDiscount} % 20 = 0)`,
    ),
  ],
);
