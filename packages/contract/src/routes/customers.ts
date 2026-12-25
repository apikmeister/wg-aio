import { createRoute, z } from "@hono/zod-openapi";
import {
  BOOKING_KINDS,
  BOOKING_STATUSES,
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
import { SEARCH_MAX, SEARCH_MIN } from "../limits.js";
import { MergeBlocker, problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, CursorQuery, IdParams, Myt } from "../shared.js";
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
    q: z
      .string()
      .trim()
      .min(SEARCH_MIN)
      .max(SEARCH_MAX)
      .openapi({ description: "Part of a name, a phone number or a plate" }),
    limit: z.coerce.number().int().min(1).max(50).optional().openapi({ description: "Defaults to 20" }),
  })
  .openapi("CustomerSearchQuery");

export const CustomerSearchItem = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    phone: z.string().openapi({ description: "Always masked, like 011-•••• 1001" }),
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

export const CustomerLot = z
  .strictObject({
    id: z.uuid(),
    category: z.enum(LOT_CATEGORIES),
    company: Named.openapi({ description: "The issuing Company" }),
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
    company: Named,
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

export const CustomerBooking = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    kind: z.enum(BOOKING_KINDS),
    status: z.enum(BOOKING_STATUSES),
    branch: BranchRef,
    vehicle: z.strictObject({
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
    }),
    start: Myt,
    end: Myt,
    readOnly: z.boolean().openapi({ description: "True at a Branch the actor can't act on" }),
  })
  .openapi("CustomerBooking");

export const CustomerVoucher = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(VOUCHER_KINDS),
    status: z.enum(VOUCHER_STATUSES),
    name: Translated.nullable().openapi({ description: "The Reward's name; null for the welcome Voucher" }),
    company: Named,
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
    bookings: z.array(CustomerBooking).openapi({
      description:
        "Every Branch's Bookings starting from today on the Demo Clock, soonest first. Cancelled and released ones are left out.",
    }),
    jobs: z.array(CustomerJob).openapi({ description: "Every Branch's, latest first, one page of them" }),
    jobsNextCursor: z.string().nullable().openapi({ description: "For the older Jobs; null when there are none" }),
    points: z.strictObject({
      balance: z.number().int(),
      pending: z.number().int(),
      debt: z.number().int(),
      onHold: z.number().int(),
      lots: z
        .array(CustomerLot)
        .openapi({ description: "The open ones, soonest expiry first. Closed Lots are left out." }),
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
    vouchers: z.array(CustomerVoucher).openapi({
      description: "Every usable one, soonest expiry first; then one page of the rest, latest expiry first",
    }),
    pastVouchersNextCursor: z
      .string()
      .nullable()
      .openapi({ description: "For older used, expired and cancelled Vouchers; null when there are none" }),
    approvers: z
      .array(Named)
      .openapi({ description: "The managers whose PIN can approve a Voucher cancel at the actor's counter" }),
    can: z
      .strictObject({
        adjust: z.boolean(),
        merge: z.boolean(),
        inviteBlack: z.boolean(),
        cancelVoucher: z.boolean(),
        qualifyingAdjustment: z.boolean().openapi({ description: "May mark an adjustment as counting toward Tier" }),
      })
      .openapi({ description: "What the signed-in Login may start from here" }),
  })
  .openapi("CustomerProfile");

export const customerProfileRoute = createRoute({
  method: "get",
  path: "/api/admin/customers/{id}",
  summary:
    "A Customer's profile with the full phone. Bookings and Jobs at other Branches are read-only. Every opening is audited.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "The profile", ...json(CustomerProfile) },
    ...adminRefusals("No such Customer"),
  },
});

export const CustomerJobPage = z
  .strictObject({ jobs: z.array(CustomerJob), nextCursor: z.string().nullable() })
  .openapi("CustomerJobPage");

export const customerJobsRoute = createRoute({
  method: "get",
  path: "/api/admin/customers/{id}/jobs",
  summary: "Older Jobs of a Customer, latest first, a page at a time after the ones the profile came with",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: CursorQuery },
  responses: {
    200: { description: "A page of Jobs", ...json(CustomerJobPage) },
    ...adminRefusals("No such Customer"),
  },
});

export const CustomerVoucherPage = z
  .strictObject({ vouchers: z.array(CustomerVoucher), nextCursor: z.string().nullable() })
  .openapi("CustomerVoucherPage");

export const customerPastVouchersRoute = createRoute({
  method: "get",
  path: "/api/admin/customers/{id}/vouchers/past",
  summary:
    "Older used, expired and cancelled Vouchers of a Customer, latest expiry first, a page at a time after the ones the profile came with",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: CursorQuery },
  responses: {
    200: { description: "A page of Vouchers", ...json(CustomerVoucherPage) },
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

export const MERGE_LOGINS = ["none", "disable_other", "move_other"] as const;

const MergePair = {
  survivorId: z.uuid().openapi({ description: "The record that's kept" }),
  otherId: z.uuid().openapi({ description: "The record merged into it" }),
};
const twoRecords = (p: { survivorId: string; otherId: string }) => p.survivorId !== p.otherId;
const notTheSame = { message: "Pick two different records", path: ["otherId"] };

export const MergePreviewQuery = z.strictObject(MergePair).refine(twoRecords, notTheSame).openapi("MergePreviewQuery");

const MergeSide = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().openapi({ description: "Masked" }),
  tier: z.enum(TIERS),
});

export const MergeMoves = z
  .strictObject({
    vehicles: z.number().int(),
    bookings: z.number().int(),
    jobs: z.number().int(),
    vouchers: z.number().int(),
    lots: z.number().int().openapi({ description: "Open Lots, each closed and made again on the record kept" }),
    points: z.number().int().openapi({ description: "Spendable Points in those Lots" }),
    pendingPoints: z.number().int(),
    debt: z.number().int().openapi({ description: "Points Debt that moves" }),
    login: z.enum(MERGE_LOGINS).openapi({
      description:
        "disable_other: both have a Login and the other's is disabled; move_other: only the other has one and it moves",
    }),
    emailMoves: z.boolean().openapi({ description: "The other Login's email moves to the kept Login, which has none" }),
  })
  .openapi("MergeMoves");

export const MergePreview = z
  .strictObject({
    survivor: MergeSide,
    other: MergeSide,
    moves: MergeMoves,
    blockers: z.array(MergeBlocker).openapi({ description: "Empty when the merge can go ahead" }),
  })
  .openapi("MergePreview");

const mergeRefusals = {
  ...adminRefusals("No such Customer"),
  403: problemResponse("Not the admin site, not a Branch Manager or the Owner, or either record is the actor's own"),
};

export const mergePreviewRoute = createRoute({
  method: "get",
  path: "/api/admin/customers/merge-preview",
  summary: "What a Customer Merge would move to the record kept, and anything blocking it",
  security: [{ apiKey: [] }],
  request: { query: MergePreviewQuery },
  responses: { 200: { description: "The preview", ...json(MergePreview) }, ...mergeRefusals },
});

export const MergeBody = z
  .strictObject({
    ...MergePair,
    password: z.string().min(1).max(256).openapi({ description: "Re-entered for this merge" }),
    confirmed: z.literal(true).openapi({ description: "The actor saw the warning" }),
  })
  .refine(twoRecords, notTheSame)
  .openapi("MergeBody");

export const MergeResult = z
  .strictObject({ survivorId: z.uuid(), otherId: z.uuid(), moved: MergeMoves })
  .openapi("MergeResult");

export const mergeRoute = createRoute({
  method: "post",
  path: "/api/admin/customers/merge",
  summary:
    "Merge two Customer records after password re-entry. The record kept gets the other's Vehicles, history, Lots (with their expiry) and Debt; the other points to it from then on.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(MergeBody) },
  responses: {
    200: { description: "Merged", ...json(MergeResult) },
    ...mergeRefusals,
    403: problemResponse(
      "Not the admin site, not a Branch Manager or the Owner, either record is the actor's own, or a wrong password",
    ),
    409: problemResponse("Blocked: a Points hold, an open Refund Request or a record already merged"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});
