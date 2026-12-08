import { createRoute, z } from "@hono/zod-openapi";
import {
  JOB_STEPS,
  LANGUAGES,
  LOT_CATEGORIES,
  LOT_STATUSES,
  MOVEMENT_CATEGORIES,
  MOVEMENT_TYPES,
  SIZE_CLASSES,
  TIER_CHANGE_REASONS,
  TIERS,
  VOUCHER_KINDS,
  VOUCHER_STATUSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { Phone } from "./auth.js";
import { BranchRef } from "./club.js";
import { Translated } from "./public.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const NewCustomerBody = z
  .strictObject({
    phone: Phone,
    name: z.string().trim().min(1).max(100),
    // what WhatsApp messages to them are written in
    messageLanguage: z.enum(LANGUAGES),
  })
  .openapi("NewCustomerBody");

export const CreatedCustomer = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    phone: z.string(),
    messageLanguage: z.enum(LANGUAGES),
    tier: z.enum(TIERS),
  })
  .openapi("CreatedCustomer");

export const customerCreateRoute = createRoute({
  method: "post",
  path: "/api/admin/customers",
  summary: "Create a Customer for a phone nobody has yet. They start on Silver with their own Referral code.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(NewCustomerBody) },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: CreatedCustomer } } },
    ...adminRefusals("Not found"),
    409: problemResponse("A Customer already has this phone"),
  },
});

const Named = z.strictObject({ id: z.uuid(), name: z.string() });

export const CustomerSearchQuery = z
  .strictObject({
    q: z.string().trim().min(2).max(100).openapi({ description: "Part of a name, a phone number or a plate" }),
    limit: z.coerce.number().int().min(1).max(50).optional().openapi({ description: "Defaults to 20" }),
  })
  .openapi("CustomerSearchQuery");

export const CustomerSearchItem = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    phone: z.string().openapi({ description: "Always masked, like +60 11-•••• 1001" }),
    tier: z.enum(TIERS),
    plates: z.array(z.string()).openapi({ description: "The plates in their Garage" }),
    mergedInto: Named.nullable().openapi({ description: "The record this one was merged into" }),
  })
  .openapi("CustomerSearchItem");

export const CustomerSearchResult = z
  .strictObject({ customers: z.array(CustomerSearchItem) })
  .openapi("CustomerSearchResult");

export const customerSearchRoute = createRoute({
  method: "get",
  path: "/api/admin/customers",
  summary: "Find Customers by name, phone or plate. Phones come back masked; the actor's own Customer is left out.",
  security: [{ apiKey: [] }],
  request: { query: CustomerSearchQuery },
  responses: {
    200: { description: "Matching Customers, best name match first", ...json(CustomerSearchResult) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or a role without the full Customer view"),
  },
});

const Company = z.strictObject({ id: z.uuid(), name: z.string() });

export const CustomerLot = z
  .strictObject({
    id: z.uuid(),
    category: z.enum(LOT_CATEGORIES),
    company: Company.openapi({ description: "The issuing Company" }),
    amount: z.number().int(),
    remaining: z.number().int(),
    status: z.enum(LOT_STATUSES),
    earnedAt: Myt,
    availableAt: Myt,
    expiresAt: Myt,
    qualifying: z.boolean(),
    originLotId: z.uuid().nullable().openapi({ description: "The Lot a returned or merged-in Lot was made from" }),
  })
  .openapi("CustomerLot");

export const CustomerMovement = z
  .strictObject({
    id: z.uuid(),
    type: z.enum(MOVEMENT_TYPES),
    category: z.enum(MOVEMENT_CATEGORIES),
    points: z.number().int(),
    balanceAfter: z.number().int(),
    at: Myt,
    company: Company,
    reason: z.string().nullable(),
  })
  .openapi("CustomerMovement");

export const CustomerJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    branch: BranchRef,
    vehicle: z.strictObject({
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
    }),
    start: Myt,
    collectedAt: Myt.nullable(),
    readOnly: z.boolean().openapi({ description: "True at a Branch the actor can't act on" }),
  })
  .openapi("CustomerJob");

export const CustomerVoucher = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(VOUCHER_KINDS),
    status: z.enum(VOUCHER_STATUSES),
    name: Translated.nullable().openapi({ description: "The Reward's name; null for the welcome Voucher" }),
    company: Company,
    expiresAt: Myt,
  })
  .openapi("CustomerVoucher");

export const CustomerProfile = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    phone: z.string().openapi({ description: "In full, for Call and WhatsApp" }),
    messageLanguage: z.enum(LANGUAGES),
    mergedInto: Named.nullable(),
    login: z.strictObject({
      status: z.enum(["unclaimed", "active", "disabled"]),
      email: z.string().nullable(),
      emailVerified: z.boolean(),
    }),
    garage: z.array(
      z.strictObject({
        id: z.uuid(),
        plate: z.string().nullable(),
        make: z.string().nullable(),
        model: z.string().nullable(),
        sizeClass: z.enum(SIZE_CLASSES),
      }),
    ),
    jobs: z.array(CustomerJob).openapi({ description: "Every Branch's, latest first" }),
    points: z.strictObject({
      balance: z.number().int(),
      pending: z.number().int(),
      debt: z.number().int(),
      onHold: z.number().int(),
      lots: z.array(CustomerLot).openapi({ description: "Soonest expiry first, closed ones included" }),
      movements: z.array(CustomerMovement).openapi({ description: "Newest first" }),
    }),
    tier: z.strictObject({
      tier: z.enum(TIERS),
      qualifying: z.number().int().openapi({ description: "Qualifying Points over the last 12 months" }),
      heldUntil: Myt.nullable().openapi({ description: "When an invited Black ends" }),
      history: z.array(
        z.strictObject({
          fromTier: z.enum(TIERS),
          toTier: z.enum(TIERS),
          reason: z.enum(TIER_CHANGE_REASONS),
          at: Myt,
        }),
      ),
    }),
    vouchers: z.array(CustomerVoucher),
    can: z
      .strictObject({ adjust: z.boolean(), merge: z.boolean(), inviteBlack: z.boolean() })
      .openapi({ description: "What the signed-in Login may start from here" }),
  })
  .openapi("CustomerProfile");

export const customerProfileRoute = createRoute({
  method: "get",
  path: "/api/admin/customers/{id}",
  summary: "A Customer's profile with the full phone. Jobs at other Branches are read-only. Every opening is audited.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "The profile", ...json(CustomerProfile) },
    ...adminRefusals("No such Customer"),
  },
});

export const BlackInvite = z
  .strictObject({ tier: z.literal("black"), heldUntil: Myt.openapi({ description: "12 months on the Demo Clock" }) })
  .openapi("BlackInvite");

export const blackInviteRoute = createRoute({
  method: "post",
  path: "/api/admin/customers/{id}/black-invite",
  summary:
    "The Owner invites a Customer to Black, held for 12 months from now. Sending it again renews it. Never on the Owner's own Customer.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "Invited", ...json(BlackInvite) },
    ...adminRefusals("No such Customer"),
    409: problemResponse("The record was merged into another"),
  },
});
