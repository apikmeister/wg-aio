import { createRoute, z } from "@hono/zod-openapi";
import { ADJUSTMENT_CATEGORIES, ADJUSTMENT_LIMIT, ADJUSTMENT_STATUSES, TIERS } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { BranchRef } from "./club.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const Password = z.string().min(1).max(256);

export const AdjustmentPerson = z.strictObject({ id: z.uuid(), name: z.string() }).openapi("AdjustmentPerson");

export const CustomerFacts = z
  .strictObject({
    tier: z.enum(TIERS),
    visits: z.number().int().openapi({ description: "Jobs collected, at any Branch" }),
    refunds: z
      .strictObject({ count: z.number().int(), sen: z.number().int() })
      .openapi({ description: "Refund Requests approved for them, not counting this one" }),
  })
  .openapi("CustomerFacts", {
    description: "Who the request is for, at a glance; null for a role that can't open the full profile",
  });

export const AdjustmentView = z
  .strictObject({
    id: z.uuid(),
    customer: z.strictObject({ id: z.uuid(), name: z.string().nullable() }),
    facts: z.union([CustomerFacts, z.null()]),
    points: z.number().int().openapi({ description: "Signed: below zero takes Points away" }),
    category: z.enum(ADJUSTMENT_CATEGORIES),
    qualifying: z.boolean().openapi({ description: "Counts toward Tier. Only the Owner sets it." }),
    reason: z.string(),
    status: z.enum(ADJUSTMENT_STATUSES),
    requester: AdjustmentPerson,
    branch: z.union([BranchRef, z.null()]).openapi({ description: "The requester's Branch; null for the Owner" }),
    requestedAt: Myt,
    decidedBy: z.union([AdjustmentPerson, z.null()]),
    decidedAt: Myt.nullable(),
    canApprove: z.boolean().openapi({ description: "Whether the signed-in Login may approve it now" }),
    canReject: z.boolean().openapi({
      description: "Whether the signed-in Login may reject it now; the Owner can for their own linked Customer",
    }),
  })
  .openapi("AdjustmentView");

export const AdjustmentBody = z
  .strictObject({
    customerId: z.uuid(),
    points: z
      .number()
      .int()
      .min(-1_000_000)
      .max(1_000_000)
      .refine((n) => n !== 0, { message: "Can't be zero" }),
    category: z.enum(ADJUSTMENT_CATEGORIES),
    reason: z.string().trim().min(1).max(500),
    qualifying: z.boolean().optional().openapi({ description: "Only the Owner may set true" }),
    password: Password.optional().openapi({
      description: `For the Owner's own adjustments over ${ADJUSTMENT_LIMIT}, unless re-entered in the last 5 minutes`,
    }),
  })
  .openapi("AdjustmentBody");

export const adjustmentRaiseRoute = createRoute({
  method: "post",
  path: "/api/admin/adjustments",
  summary: `Adjust a Customer's Points with a reason. A Branch Manager's ±${ADJUSTMENT_LIMIT} or less applies now and larger waits for the Owner; the Owner's over ${ADJUSTMENT_LIMIT} applies after password re-entry.`,
  security: [{ apiKey: [] }],
  request: { body: jsonBody(AdjustmentBody) },
  responses: {
    201: { description: "Applied, or waiting for the Owner", ...json(AdjustmentView) },
    ...adminRefusals("No such Customer"),
    403: problemResponse(
      "Not the admin site, a role that can't adjust, the actor's own Customer, a wrong password or none given",
    ),
    409: problemResponse("Takes more Points than the Customer has"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});

export const AdjustmentListQuery = z
  .strictObject({
    status: z.enum(ADJUSTMENT_STATUSES).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Defaults to 50" }),
  })
  .openapi("AdjustmentListQuery");

export const AdjustmentPage = z
  .strictObject({ adjustments: z.array(AdjustmentView), nextCursor: z.string().nullable() })
  .openapi("AdjustmentPage");

export const adjustmentListRoute = createRoute({
  method: "get",
  path: "/api/admin/adjustments",
  summary:
    "Adjustment Requests, newest first, rejected ones included. The Owner sees every one, a Branch Manager their own Branch's.",
  security: [{ apiKey: [] }],
  request: { query: AdjustmentListQuery },
  responses: {
    200: { description: "A page of Adjustment Requests", ...json(AdjustmentPage) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or a role that never sees Adjustment Requests"),
  },
});

export const AdjustmentDecideBody = z
  .strictObject({
    decision: z.enum(["approve", "reject"]),
    password: Password,
    qualifying: z.boolean().optional().openapi({ description: "Defaults to what the requester asked for" }),
  })
  .openapi("AdjustmentDecideBody");

export const adjustmentDecideRoute = createRoute({
  method: "post",
  path: "/api/admin/adjustments/{id}/decide",
  summary:
    "The Owner approves or rejects a waiting Adjustment Request after re-entering their password. A request for their own linked Customer can only be rejected.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(AdjustmentDecideBody) },
  responses: {
    200: { description: "Decided", ...json(AdjustmentView) },
    ...adminRefusals("No such Adjustment Request"),
    403: problemResponse("Not the admin site, not the Owner, approving for their own Customer, or a wrong password"),
    409: problemResponse("Already decided, or takes more Points than the Customer has"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});
