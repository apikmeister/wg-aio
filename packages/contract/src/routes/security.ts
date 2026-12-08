import { createRoute, z } from "@hono/zod-openapi";
import { SESSION_SITES, STAFF_ROLES } from "../enums.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const minutes = z.number().int();

export const SECURITY_EVENTS = ["sign_in", "sign_in_failed", "locked", "sessions_revoked"] as const;
// what a lockout locked: the identifier signed in with, the client IP, or a signed-in Staff member's password
export const LOCK_SCOPES = ["identifier", "ip", "password"] as const;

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
    signInLockout: z.strictObject({ attempts: z.number().int(), minutes }),
    otp: z.strictObject({ digits: z.number().int(), expiryMinutes: minutes, attempts: z.number().int() }),
    sessions: z.strictObject({ clubDays: z.number().int(), adminHours: z.number().int(), adminIdleMinutes: minutes }),
    reauthMinutes: minutes,
  })
  .openapi("SecurityBaseline", { description: "The sign-in rules the server enforces, as it enforces them" });

export const SecurityView = z
  .strictObject({
    events: z
      .array(SecurityEvent)
      .openapi({ description: "The latest 50 sign-ins, failures, lockouts and revoked sessions, newest first" }),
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

export const sessionRevokeRoute = createRoute({
  method: "post",
  path: "/api/admin/sessions/{id}/revoke",
  summary: "The Owner ends anyone's session on either site; its next request is refused",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: { 204: { description: "Session ended" }, ...refusals },
});
