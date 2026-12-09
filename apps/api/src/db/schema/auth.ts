import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, primaryKey, smallint, text, uuid } from "drizzle-orm/pg-core";
import { bytea, e164, id, timestamps, tstz } from "./columns.js";
import { authTokenKind, otpPurpose, sessionSite, site } from "./enums.js";
import { login } from "./people.js";

// every time in this file is real time, never the Demo Clock

export const session = pgTable(
  "session",
  {
    id: id(),
    // SHA-256 of the cookie token, never the token
    tokenHash: bytea().notNull().unique("session_token_hash"),
    loginId: uuid()
      .notNull()
      .references(() => login.id),
    site: sessionSite().notNull(),
    lastSeenAt: tstz().notNull(),
    expiresAt: tstz().notNull(),
    reauthAt: tstz(),
    revokedAt: tstz(),
    ipHash: text(),
    userAgent: text(),
    ...timestamps,
  },
  (t) => [index().on(t.loginId, t.revokedAt), index().on(t.expiresAt)],
);

export const otpCode = pgTable(
  "otp_code",
  {
    id: id(),
    phone: text().notNull(),
    purpose: otpPurpose().notNull(),
    codeHash: bytea().notNull(),
    attempts: smallint().notNull().default(0),
    expiresAt: tstz().notNull(),
    consumedAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.phone),
    e164("otp_code_phone_e164", t.phone),
    check("otp_code_attempts", sql`${t.attempts} BETWEEN 0 AND 3`),
  ],
);

export const rateLimit = pgTable(
  "rate_limit",
  {
    bucket: text().notNull(),
    windowStart: tstz().notNull(),
    count: integer().notNull(),
    ...timestamps,
  },
  (t) => [primaryKey({ columns: [t.bucket, t.windowStart] })],
);

export const authToken = pgTable(
  "auth_token",
  {
    tokenHash: bytea().primaryKey(),
    kind: authTokenKind().notNull(),
    loginId: uuid().references(() => login.id),
    // the address a verify link is for; it moves onto the Login only once verified
    email: text(),
    expiresAt: tstz().notNull(),
    // one use
    consumedAt: tstz(),
    ...timestamps,
  },
  (t) => [
    index().on(t.loginId),
    check("auth_token_verify_email", sql`(${t.kind} = 'email_verify') = (${t.email} IS NOT NULL)`),
  ],
);

// Demo Mode only; a changed Access Code invalidates every token
export const accessToken = pgTable("access_token", {
  tokenHash: bytea().primaryKey(),
  site: site().notNull(),
  accessCodeHash: text().notNull(),
  expiresAt: tstz().notNull(),
  ...timestamps,
});
