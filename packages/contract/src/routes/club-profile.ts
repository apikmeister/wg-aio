import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { customerRefusals, IdParams, Myt } from "../shared.js";
import { Email, Me, Phone } from "./auth.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const Password = z.string().min(1).max(256);

export const ClubSession = z
  .strictObject({
    id: z.uuid(),
    device: z.string().nullable().openapi({ description: "The browser's user agent, as it signed in" }),
    createdAt: Myt,
    lastSeenAt: Myt,
    current: z.boolean().openapi({ description: "The session making this request" }),
  })
  .openapi("ClubSession");

export const ClubProfile = z
  .strictObject({
    me: Me,
    name: z.string(),
    phone: Phone,
    messageLanguage: z.enum(LANGUAGES).openapi({ description: "The language of every message to this Customer" }),
    email: z
      .strictObject({ address: Email, verified: z.boolean() })
      .nullable()
      .openapi({ description: "Only a verified email signs in with a password" }),
    pendingEmail: Email.nullable().openapi({ description: "An email added but not yet verified from its link" }),
    hasPassword: z.boolean(),
    sessions: z.array(ClubSession).openapi({ description: "Active Member App sessions, newest first" }),
  })
  .openapi("ClubProfile");

const profileResponse = { description: "Profile", ...json(ClubProfile) };

export const clubProfileRoute = createRoute({
  method: "get",
  path: "/api/club/profile",
  summary: "The signed-in Customer's profile, sign-in details and active Member App sessions",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: { 200: profileResponse, ...customerRefusals },
});

const profileFields = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  messageLanguage: z.enum(LANGUAGES).optional(),
});

export const ClubProfileBody = profileFields
  .refine((b) => b.name !== undefined || b.messageLanguage !== undefined, { message: "Nothing to save" })
  .openapi("ClubProfileBody");

export const clubProfileUpdateRoute = createRoute({
  method: "put",
  path: "/api/club/profile",
  summary: "Change the signed-in Customer's name or message language. The interface language stays on the Login.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ClubProfileBody) },
  responses: { 200: profileResponse, ...customerRefusals },
});
export const clubSessionRevokeRoute = createRoute({
  method: "post",
  path: "/api/club/profile/sessions/{id}/revoke",
  summary: "End one of the signed-in Customer's own Member App sessions. Ending the current one signs out.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    204: { description: "Session ended" },
    ...customerRefusals,
    404: problemResponse("No such active session of this Login"),
  },
});

export const ClubPasswordBody = z
  .strictObject({
    currentPassword: Password.optional().openapi({ description: "Needed once a password is set" }),
    newPassword: Password,
  })
  .openapi("ClubPasswordBody");

export const clubPasswordRoute = createRoute({
  method: "put",
  path: "/api/club/profile/password",
  summary: "Set a first password, or change it with the current one. Ends every other session of this Login.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ClubPasswordBody) },
  responses: {
    204: { description: "Password saved" },
    ...customerRefusals,
    400: problemResponse("Invalid input or a weak password"),
    403: problemResponse("Not the club site, or the current password is missing or wrong"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});
