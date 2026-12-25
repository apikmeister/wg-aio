import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, REFERRAL_OUTCOMES, SESSION_SITES, STAFF_ROLES, THEME_CHOICES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";

export const Phone = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/)
  .openapi("Phone", { example: "+601100001001" });
export const Email = z.email().max(254).openapi("Email");
// the length and common-password rules are checked on the server, so the answer can say which one failed
const Password = z.string().min(1).max(256);
const Token = z.string().min(20).max(100);

export const Me = z
  .strictObject({
    id: z.uuid(),
    site: z.enum(SESSION_SITES),
    customerId: z.uuid().nullable(),
    staff: z
      .strictObject({ role: z.enum(STAFF_ROLES), branchId: z.uuid().nullable(), displayName: z.string() })
      .nullable(),
    uiLanguage: z.enum(LANGUAGES),
    theme: z.enum(THEME_CHOICES),
  })
  .openapi("Me");

const meResponse = { description: "Signed in", content: { "application/json": { schema: Me } } };
const noContent = (description: string) => ({ description });

export const OtpRequestBody = z.strictObject({ phone: Phone }).openapi("OtpRequestBody");
export const OtpSent = z.strictObject({ resendInSeconds: z.number().int() }).openapi("OtpSent");

export const clubOtpRoute = createRoute({
  method: "post",
  path: "/api/club/auth/otp",
  summary: "Send a sign-in code by SMS. Same answer whether or not the phone is known.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(OtpRequestBody) },
  responses: {
    202: { description: "Code sent", content: { "application/json": { schema: OtpSent } } },
    400: problemResponse("Invalid input"),
    429: problemResponse("Too soon or too many codes"),
  },
});

// eight letters and digits, as printed; read in any case
export const ReferralCode = z
  .string()
  .regex(/^[A-Za-z0-9]{8}$/)
  .openapi("ReferralCode", { example: "K7RW2MPA" });

export const OtpVerifyBody = z
  .strictObject({
    phone: Phone,
    code: z.string().regex(/^\d{6}$/),
    language: z.enum(LANGUAGES).optional(),
    referral: z
      .strictObject({
        code: ReferralCode,
        via: z.enum(["link", "code_at_signup"]).openapi({ description: "Came by a Referral link, or typed the code" }),
      })
      .optional()
      .openapi({ description: "Taken only before the Customer's first Job is Collected, from one referrer" }),
  })
  .openapi("OtpVerifyBody");

export const ClubVerified = Me.extend({
  referral: z
    .enum(REFERRAL_OUTCOMES)
    .optional()
    .openapi({ description: "What became of the Referral code, when one was given" }),
}).openapi("ClubVerified");

export const clubVerifyRoute = createRoute({
  method: "post",
  path: "/api/club/auth/verify",
  summary:
    "Check a sign-in code. Signs in, claims an existing Customer, or signs up a new one. A Referral code the rules refuse never stops the sign-in.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(OtpVerifyBody) },
  responses: {
    200: { description: "Signed in", content: { "application/json": { schema: ClubVerified } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Wrong or expired code"),
    429: problemResponse("Locked"),
  },
});

export const ClubSignInBody = z.strictObject({ email: Email, password: Password }).openapi("ClubSignInBody");

export const clubSignInRoute = createRoute({
  method: "post",
  path: "/api/club/auth/sign-in",
  summary: "Sign in with a verified email and password",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ClubSignInBody) },
  responses: {
    200: meResponse,
    400: problemResponse("Invalid input"),
    401: problemResponse("Wrong details"),
    429: problemResponse("Locked"),
  },
});

export const AdminSignInBody = z
  .strictObject({ identifier: z.union([Email, Phone]), password: Password })
  .openapi("AdminSignInBody");

export const adminSignInRoute = createRoute({
  method: "post",
  path: "/api/admin/auth/sign-in",
  summary: "Staff sign-in with email or phone and a password",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(AdminSignInBody) },
  responses: {
    200: meResponse,
    400: problemResponse("Invalid input"),
    401: problemResponse("Wrong details"),
    429: problemResponse("Locked"),
  },
});

const meRoute = (site: "club" | "admin") =>
  createRoute({
    method: "get",
    path: `/api/${site}/auth/me`,
    summary: "The signed-in Login",
    security: [{ apiKey: [] }],
    responses: { 200: meResponse, 401: problemResponse("Not signed in") },
  });
export const clubMeRoute = meRoute("club");
export const adminMeRoute = meRoute("admin");

const signOutRoute = (site: "club" | "admin") =>
  createRoute({
    method: "post",
    path: `/api/${site}/auth/sign-out`,
    summary: "End this session",
    security: [{ apiKey: [] }],
    responses: { 204: noContent("Signed out"), 401: problemResponse("Not signed in") },
  });
export const clubSignOutRoute = signOutRoute("club");
export const adminSignOutRoute = signOutRoute("admin");

const signOutEverywhereRoute = (site: "club" | "admin") =>
  createRoute({
    method: "post",
    path: `/api/${site}/auth/sign-out-everywhere`,
    summary: "End every session of this Login, on both sites",
    security: [{ apiKey: [] }],
    responses: { 204: noContent("Signed out everywhere"), 401: problemResponse("Not signed in") },
  });
export const clubSignOutEverywhereRoute = signOutEverywhereRoute("club");
export const adminSignOutEverywhereRoute = signOutEverywhereRoute("admin");

export const ReauthBody = z.strictObject({ password: Password }).openapi("ReauthBody");

export const adminReauthRoute = createRoute({
  method: "post",
  path: "/api/admin/auth/reauth",
  summary: "Re-enter the password before a sensitive action. Good for 5 minutes.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ReauthBody) },
  responses: {
    204: noContent("Confirmed"),
    400: problemResponse("Invalid input"),
    401: problemResponse("Wrong password or not signed in"),
    429: problemResponse("Locked"),
  },
});

export const ClubForgotBody = z.strictObject({ email: Email }).openapi("ClubForgotBody");
export const AdminForgotBody = z.strictObject({ identifier: z.union([Email, Phone]) }).openapi("AdminForgotBody");

const accepted = { description: "If the account exists, a link is on its way" };

export const clubForgotRoute = createRoute({
  method: "post",
  path: "/api/club/auth/forgot",
  summary: "Send a password reset link. Same answer whether or not the email is known.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ClubForgotBody) },
  responses: { 202: accepted, 400: problemResponse("Invalid input"), 429: problemResponse("Too many requests") },
});

export const adminForgotRoute = createRoute({
  method: "post",
  path: "/api/admin/auth/forgot",
  summary: "Send a password reset link. Same answer whether or not the account is known.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(AdminForgotBody) },
  responses: { 202: accepted, 400: problemResponse("Invalid input"), 429: problemResponse("Too many requests") },
});

export const SetPasswordBody = z.strictObject({ token: Token, password: Password }).openapi("SetPasswordBody");

const resetRoute = (site: "club" | "admin") =>
  createRoute({
    method: "post",
    path: `/api/${site}/auth/reset`,
    summary: "Set a new password from a reset link. Ends every session.",
    security: [{ apiKey: [] }],
    request: { body: jsonBody(SetPasswordBody) },
    responses: {
      204: noContent("Password set"),
      400: problemResponse("Invalid input, weak password, or a used or expired link"),
    },
  });
export const clubResetRoute = resetRoute("club");
export const adminResetRoute = resetRoute("admin");

export const inviteAcceptRoute = createRoute({
  method: "post",
  path: "/api/admin/auth/invite/accept",
  summary: "Set the first password from a Staff invite",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(SetPasswordBody) },
  responses: {
    204: noContent("Password set"),
    400: problemResponse("Invalid input, weak password, or a used or expired link"),
  },
});

export const SetPinBody = z.strictObject({ pin: z.string().regex(/^\d{6}$/) }).openapi("SetPinBody");

// a manager's PIN approving one action at someone's counter, such as voiding a payment
export const ManagerApprovalBody = z
  .strictObject({
    approverLoginId: z.uuid(),
    pin: SetPinBody.shape.pin,
    reason: z.string().trim().min(1).max(500),
  })
  .openapi("ManagerApprovalBody");

export const setPinRoute = createRoute({
  method: "put",
  path: "/api/admin/profile/pin",
  summary: "Set the Manager PIN. Branch Managers and the Owner, after password re-entry.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(SetPinBody) },
  responses: {
    204: noContent("PIN set"),
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not allowed, or the password needs re-entering"),
  },
});
