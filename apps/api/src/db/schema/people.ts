import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { e164, id, timestamps, tstz } from "./columns.js";
import { language, staffRole, theme, tier } from "./enums.js";
import { branch } from "./org.js";

export const customer = pgTable(
  "customer",
  {
    id: id(),
    phone: text().notNull().unique(),
    name: text().notNull(),
    messageLanguage: language().notNull(),
    tier: tier().notNull(),
    blackInvitedUntil: tstz(),
    // the monthly Tier check this Customer has been through; null until the first run sees them
    tierCheckedAt: tstz(),
    // cached, written in the same transaction as each movement
    pointsBalance: integer().notNull().default(0),
    pointsPending: integer().notNull().default(0),
    qualifyingPoints12m: integer("qualifying_points_12m").notNull().default(0),
    referralCode: text().notNull().unique("customer_referral_code"),
    referredByCustomerId: uuid().references((): AnyPgColumn => customer.id),
    firstJobCollectedAt: tstz(),
    mergedIntoId: uuid().references((): AnyPgColumn => customer.id),
    ...timestamps,
  },
  (t) => [
    e164("customer_phone_e164", t.phone),
    // lets login carry (customer_id, phone) as one foreign key
    unique("customer_id_phone").on(t.id, t.phone),
    index("customer_name_trgm").using("gin", t.name.op("gin_trgm_ops")),
    index().on(t.tier),
    index().on(t.referredByCustomerId),
    index().on(t.mergedIntoId),
  ],
);

export const login = pgTable(
  "login",
  {
    id: id(),
    phone: text().unique("login_phone"),
    email: text(),
    emailVerifiedAt: tstz(),
    passwordHash: text(),
    customerId: uuid().unique("login_customer"),
    staffRole: staffRole(),
    staffBranchId: uuid().references(() => branch.id),
    staffDisplayName: text(),
    staffActive: boolean().notNull().default(false),
    pinHash: text(),
    pinFailedCount: smallint().notNull().default(0),
    pinLockedUntil: tstz(),
    uiLanguage: language().notNull(),
    // null follows the phone's light or dark setting
    theme: theme(),
    disabledAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.staffRole),
    index().on(t.staffBranchId),
    uniqueIndex("login_email_lower").on(sql`lower(${t.email})`),
    e164("login_phone_e164", t.phone),
    check("login_phone_or_email", sql`num_nonnulls(${t.phone}, ${t.email}) >= 1`),
    // a Customer's Login signs in by phone, and it follows the Customer's phone
    check("login_customer_has_phone", sql`${t.customerId} IS NULL OR ${t.phone} IS NOT NULL`),
    foreignKey({
      name: "login_customer_phone_fk",
      columns: [t.customerId, t.phone],
      foreignColumns: [customer.id, customer.phone],
    }).onUpdate("cascade"),
    check(
      "login_staff_branch",
      sql`CASE WHEN ${t.staffRole} IN ('branch_manager', 'front_desk', 'detailer') THEN ${t.staffBranchId} IS NOT NULL
        ELSE ${t.staffBranchId} IS NULL END`,
    ),
  ],
);
