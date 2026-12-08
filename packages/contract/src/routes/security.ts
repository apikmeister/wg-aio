import { createRoute, z } from "@hono/zod-openapi";
import { SESSION_SITES, STAFF_ROLES } from "../enums.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const minutes = z.number().int();

export const SECURITY_EVENTS = ["sign_in", "sign_in_failed", "locked", "sessions_revoked"] as const;
// what a lockout locked: the identifier signed in with, the client IP, or a signed-in Staff member's password
export const LOCK_SCOPES = ["identifier", "ip", "password"] as const;

// what asks a signed-in Staff member for their password again
export const REAUTH_ACTIONS = [
  "adjustments_over_limit",
  "staff_role_change",
  "refund_approval",
  "customer_merge",
  "terms_and_prices",
  "manager_pin",
] as const;

export const SecurityEvent = z
  .strictObject({
    id: z.number().int(),
    kind: z.enum(SECURITY_EVENTS),
    login: z
      .strictObject({ id: z.uuid(), name: z.string().nullable() })
      .nullable()
      .openapi({ description: "Null when the identifier matched no Login" }),
    site: z.enum(SESSION_SITES).nullable(),
    scope: z.enum(LOCK_SCOPES).nullable().openapi({ description: "For a lockout: what was locked" }),
    at: Myt.openapi({ description: "Real time, never the Demo Clock" }),
  })
  .openapi("SecurityEvent");

export const SecurityLockout = z
  .strictObject({
    id: z.number().int().openapi({ description: "The audit entry that recorded the lockout" }),
    login: z
      .strictObject({ id: z.uuid(), name: z.string().nullable() })
      .nullable()
      .openapi({ description: "Null when the identifier matched no Login" }),
    site: z.enum(SESSION_SITES).nullable(),
    scope: z.enum(LOCK_SCOPES),
    at: Myt.openapi({ description: "When it locked, in real time" }),
    until: Myt.openapi({ description: "When it unlocks on its own, in real time" }),
  })
  .openapi("SecurityLockout");

export const SecuritySession = z
  .strictObject({
    id: z.uuid(),
    site: z.enum(SESSION_SITES),
    login: z.strictObject({
      id: z.uuid(),
      name: z.string().nullable(),
      role: z.enum(STAFF_ROLES).nullable().openapi({ description: "Null for a Customer on the Member App" }),
    }),
    device: z.string().nullable().openapi({ description: "The browser's user agent, as it signed in" }),
    createdAt: Myt,
    lastSeenAt: Myt,
    current: z.boolean().openapi({ description: "The session making this request" }),
  })
  .openapi("SecuritySession");

export const SecurityBaseline = z
  .strictObject({
    passwordMinLength: z.number().int(),
    signInLockout: z.strictObject({
      attempts: z.number().int().openapi({ description: "Wrong passwords for one sign-in name" }),
      addressAttempts: z.number().int().openapi({ description: "Wrong passwords from one network address" }),
      minutes,
    }),
    otp: z.strictObject({ digits: z.number().int(), expiryMinutes: minutes, attempts: z.number().int() }),
    sessions: z.strictObject({ clubDays: z.number().int(), adminHours: z.number().int(), adminIdleMinutes: minutes }),
    reauth: z.strictObject({
      minutes: minutes.openapi({ description: "How recently the password must have been entered" }),
      adjustmentsOver: z.number().int().openapi({ description: "Points above which an adjustment needs it" }),
      actions: z.array(z.enum(REAUTH_ACTIONS)),
    }),
  })
  .openapi("SecurityBaseline", { description: "The sign-in rules the server enforces, as it enforces them" });

export const SecurityView = z
  .strictObject({
    events: z
      .array(SecurityEvent)
      .openapi({ description: "The latest 50 sign-ins, failures, lockouts and revoked sessions, newest first" }),
    lockouts: z
      .array(SecurityLockout)
      .openapi({ description: "Every lockout still in force, however old its audit entry, newest first" }),
    sessions: z
      .array(SecuritySession)
      .openapi({ description: "The newest 200 active sessions on either site, newest first" }),
    baseline: SecurityBaseline,
  })
  .openapi("SecurityView");

const refusals = adminRefusals("No such active session");

export const securityRoute = createRoute({
  method: "get",
  path: "/api/admin/security",
  summary: "Sign-in security for the Owner: recent sign-ins and failures, lockouts, active sessions and the baseline",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: {
    200: { description: "Sign-in security", ...json(SecurityView) },
    400: refusals[400],
    401: refusals[401],
    403: refusals[403],
  },
});

export const securityBaselineRoute = createRoute({
  method: "get",
  path: "/api/public/security-baseline",
  summary: "The sign-in rules the server enforces, for the How it's built page",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "The baseline", ...json(SecurityBaseline) } },
});

export const sessionRevokeRoute = createRoute({
  method: "post",
  path: "/api/admin/sessions/{id}/revoke",
  summary: "The Owner ends anyone's session on either site; its next request is refused",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: { 204: { description: "Session ended" }, ...refusals },
});
