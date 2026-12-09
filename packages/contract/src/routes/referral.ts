import { createRoute, z } from "@hono/zod-openapi";
import { REFERRAL_STATUSES } from "../enums.js";
import { customerRefusals, Myt } from "../shared.js";
import { ReferralCode } from "./auth.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const ReferredCustomer = z
  .strictObject({
    name: z.string().nullable().openapi({ description: "Null until they give one" }),
    joinedAt: Myt,
    status: z.enum(REFERRAL_STATUSES),
    points: z.number().int().openapi({ description: "What this Referral earned the referrer, Pending included" }),
  })
  .openapi("ReferredCustomer");

export const ClubReferral = z
  .strictObject({
    code: ReferralCode,
    link: z.url().openapi({ description: "The public site, which forwards to sign-up with the code filled in" }),
    referredBy: z.strictObject({ name: z.string().nullable() }).nullable(),
    joined: z.array(ReferredCustomer).openapi({ description: "Newest first" }),
    pointsEarned: z.number().int().openapi({ description: "Every Referral's Points together, Pending included" }),
  })
  .openapi("ClubReferral");

export const clubReferralRoute = createRoute({
  method: "get",
  path: "/api/club/referral",
  summary: "The signed-in Customer's Referral link and code, who joined with it, and the Points it earned",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: {
    200: { description: "Referral", ...json(ClubReferral) },
    ...customerRefusals,
  },
});
