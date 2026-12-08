import { createRoute, z } from "@hono/zod-openapi";
import { SESSION_SITES, STAFF_ROLES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { IdParams, Myt } from "../shared.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const SECURITY_EVENTS = ["sign_in", "sign_in_failed", "locked", "sessions_revoked"] as const;

export const SecurityEvent = z
  .strictObject({
    id: z.number().int(),
    kind: z.enum(SECURITY_EVENTS),
    login: z
      .strictObject({ id: z.uuid(), name: z.string().nullable() })
      .nullable()
      .openapi({ description: "Null when the identifier matched no Login" }),
    site: z.enum(SESSION_SITES).nullable(),
    scope: z
      .enum(["identifier", "ip", "password"])
      .nullable()
      .openapi({ description: "For a lockout: what was locked" }),
    at: Myt.openapi({ description: "Real time, never the Demo Clock" }),
  })
  .openapi("SecurityEvent");

export const SecuritySession = z
  .strictObject({
    id: z.uuid(),
    login: z.strictObject({ id: z.uuid(), name: z.string().nullable(), role: z.enum(STAFF_ROLES) }),
    device: z.string().nullable().openapi({ description: "The browser's user agent, as it signed in" }),
    createdAt: Myt,
    lastSeenAt: Myt,
    current: z.boolean().openapi({ description: "The session making this request" }),
  })
  .openapi("SecuritySession");

export const SecurityView = z
  .strictObject({
    events: z
      .array(SecurityEvent)
      .openapi({ description: "Recent sign-ins, failures, lockouts and revoked sessions, newest first" }),
    sessions: z.array(SecuritySession).openapi({ description: "Every active Admin Portal session, newest first" }),
  })
  .openapi("SecurityView");

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, or not the Owner"),
};

export const securityRoute = createRoute({
  method: "get",
  path: "/api/admin/security",
  summary: "Sign-in security for the Owner: recent sign-ins and failures, lockouts and every active Admin session",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: { 200: { description: "Sign-in security", ...json(SecurityView) }, ...refusals },
});

export const sessionRevokeRoute = createRoute({
  method: "post",
  path: "/api/admin/sessions/{id}/revoke",
  summary: "The Owner ends anyone's Admin session; its next request is refused",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    204: { description: "Session ended" },
    ...refusals,
    404: problemResponse("No such active Admin session"),
  },
});
