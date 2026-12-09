import { createRoute, z } from "@hono/zod-openapi";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { IdParams, Myt } from "../shared.js";
import { Me } from "./auth.js";
import { PreferencesBody } from "./club.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const Password = z.string().min(1).max(256);

// one signed-in browser, on either site
export const LoginSession = z
  .strictObject({
    id: z.uuid(),
    device: z.string().nullable().openapi({ description: "The browser's user agent, as it signed in" }),
    createdAt: Myt,
    lastSeenAt: Myt,
    current: z.boolean().openapi({ description: "The session making this request" }),
  })
  .openapi("LoginSession");

export const StaffProfile = z
  .strictObject({
    me: Me,
    managerPin: z
      .strictObject({ set: z.boolean() })
      .nullable()
      .openapi({ description: "Null for a role that never holds a Manager PIN" }),
    sessions: z.array(LoginSession).openapi({ description: "Active Admin Portal sessions, newest first" }),
  })
  .openapi("StaffProfile");

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site"),
};

export const staffProfileRoute = createRoute({
  method: "get",
  path: "/api/admin/profile",
  summary: "The signed-in Staff member's profile and active Admin sessions",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: { 200: { description: "Profile", ...json(StaffProfile) }, ...refusals },
});

export const staffSessionRevokeRoute = createRoute({
  method: "post",
  path: "/api/admin/profile/sessions/{id}/revoke",
  summary: "End one of the signed-in Staff member's own Admin sessions. Ending the current one signs out.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    204: { description: "Session ended" },
    ...refusals,
    404: problemResponse("No such active session of this Login"),
  },
});

export const PasswordChangeBody = z
  .strictObject({
    currentPassword: Password.optional().openapi({ description: "Needed once a password is set" }),
    newPassword: Password,
  })
  .openapi("PasswordChangeBody");

export const staffPasswordRoute = createRoute({
  method: "put",
  path: "/api/admin/profile/password",
  summary: "Change the password with the current one. Ends every other session of this Login, on both sites.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PasswordChangeBody) },
  responses: {
    204: { description: "Password changed" },
    400: problemResponse("Invalid input or a weak password"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or the current password is missing or wrong"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});

export const staffPreferencesRoute = createRoute({
  method: "put",
  path: "/api/admin/profile/preferences",
  summary: "Save the signed-in Staff member's interface language and theme to their Login",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PreferencesBody) },
  responses: { 200: { description: "Signed in", ...json(Me) }, ...refusals },
});
