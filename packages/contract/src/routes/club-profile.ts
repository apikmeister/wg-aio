import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { customerRefusals, IdParams, Myt } from "../shared.js";
import { Email, Me, OtpSent, Phone } from "./auth.js";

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

export const PhoneCodeBody = z.strictObject({ phone: Phone }).openapi("PhoneCodeBody");

export const clubPhoneCodeRoute = createRoute({
  method: "post",
  path: "/api/club/profile/phone/code",
  summary: "Send a code by SMS to the new phone. Whether the number is taken is only said once the code is right.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PhoneCodeBody) },
  responses: {
    202: { description: "Code sent", ...json(OtpSent) },
    ...customerRefusals,
    409: problemResponse("That is already this Customer's phone"),
    429: problemResponse("Too soon or too many codes"),
  },
});

export const PhoneChangeBody = z
  .strictObject({ phone: Phone, code: z.string().regex(/^\d{6}$/) })
  .openapi("PhoneChangeBody");

export const clubPhoneChangeRoute = createRoute({
  method: "put",
  path: "/api/club/profile/phone",
  summary:
    "Move the Customer and their Login to the new phone with the code sent to it. Ends every other session of this Login.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PhoneChangeBody) },
  responses: {
    200: profileResponse,
    ...customerRefusals,
    403: problemResponse("Not the club site, or a wrong or expired code"),
    409: problemResponse("The number belongs to another record: contact a branch"),
  },
});

export const EmailAddBody = z
  .strictObject({
    email: Email,
    password: Password.optional().openapi({ description: "The current password, needed once the Login has one" }),
  })
  .openapi("EmailAddBody");

export const clubEmailAddRoute = createRoute({
  method: "post",
  path: "/api/club/profile/email",
  summary:
    "Send a verification link to an email. Same answer whether or not the email is someone else's. A Login with a password re-enters it.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(EmailAddBody) },
  responses: {
    202: { description: "If the email can be used, a link is on its way" },
    ...customerRefusals,
    403: problemResponse("Not the club site, or the current password is missing or wrong"),
    429: problemResponse("Too many requests, or locked after too many wrong passwords"),
  },
});

export const VerifyEmailBody = z.strictObject({ token: z.string().min(20).max(100) }).openapi("VerifyEmailBody");

export const clubVerifyEmailRoute = createRoute({
  method: "post",
  path: "/api/club/auth/verify-email",
  summary: "Verify an email from its link. Needs no session.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(VerifyEmailBody) },
  responses: {
    204: { description: "Verified" },
    400: problemResponse("Invalid input, or a used, expired or no longer usable link"),
  },
});
