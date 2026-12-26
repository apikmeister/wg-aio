import { createRoute, z } from "@hono/zod-openapi";
import { LOT_STATUSES, PAYMENT_METHODS, REFUND_KINDS, REFUND_REQUEST_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { AdjustmentPerson, CustomerFacts } from "./adjustments.js";
import { BranchRef } from "./club.js";
import { Translated } from "./public.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const Password = z.string().min(1).max(256);
const Reason = z.string().trim().min(1).max(500);
const AmountSen = z.number().int().min(1).max(100_000_000);

export const RefundPayment = z
  .strictObject({
    id: z.uuid(),
    method: z.enum(PAYMENT_METHODS),
    amountSen: z.number().int(),
    refundsPaymentId: z.uuid().openapi({ description: "The payment the money went back through" }),
  })
  .openapi("RefundPayment");

export const RefundRequestView = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(REFUND_KINDS),
    job: z.strictObject({ id: z.uuid(), code: z.string() }).nullable(),
    carSale: z.strictObject({ id: z.uuid(), car: z.string() }).nullable(),
    customer: z.strictObject({ id: z.uuid(), name: z.string() }),
    facts: z.union([CustomerFacts, z.null()]),
    services: z.array(Translated).openapi({ description: "The work on the Job; empty for a car sale" }),
    branch: z.union([BranchRef, z.null()]).openapi({ description: "The Job's Branch; null for a car sale" }),
    amountSen: z.number().int(),
    isFull: z.boolean().openapi({ description: "Worked out by the server: the whole of the money paid" }),
    paidSen: z.number().int().openapi({ description: "Money paid on the Job or sale, before any refund" }),
    refundedSen: z.number().int().openapi({ description: "Refunded on it so far, by any request" }),
    reason: z.string(),
    status: z.enum(REFUND_REQUEST_STATUSES),
    lot: z
      .strictObject({
        id: z.uuid(),
        points: z.number().int(),
        remaining: z.number().int(),
        status: z.enum(LOT_STATUSES),
      })
      .nullable()
      .openapi({
        description: "The Points Lot the sale earned, frozen while the request is open; null if it earned none",
      }),
    raisedBy: AdjustmentPerson,
    raisedAt: Myt,
    decidedBy: z.union([AdjustmentPerson, z.null()]),
    decidedAt: Myt.nullable(),
    refunds: z.array(RefundPayment).openapi({ description: "Where the money went back, once approved" }),
    pointsClawedBack: z.number().int().openapi({ description: "Taken back once approved; 0 until then" }),
    pointsReturned: z
      .number()
      .int()
      .openapi({ description: "Spent Points given back by a full refund once approved; 0 otherwise" }),
    canApprove: z.boolean().openapi({ description: "Whether the signed-in Login may approve it now" }),
    canReject: z.boolean().openapi({ description: "Whether the signed-in Login may reject it now" }),
  })
  .openapi("RefundRequestView");

export const RefundRaiseState = z
  .strictObject({
    leftSen: z
      .number()
      .int()
      .openapi({ description: "Money paid less what's been refunded: the most a request can ask for" }),
    open: z
      .strictObject({
        id: z.uuid(),
        amountSen: z.number().int(),
        frozenPoints: z
          .number()
          .int()
          .nullable()
          .openapi({ description: "The Points frozen while it waits; null if the sale earned none" }),
      })
      .nullable()
      .openapi({ description: "The request waiting for the Owner, if there is one" }),
    canRaise: z.boolean().openapi({ description: "Whether the signed-in Login may raise one on it now" }),
  })
  .openapi("RefundRaiseState");

export const RefundRaiseBody = z
  .union([
    z.strictObject({ jobId: z.uuid(), amountSen: AmountSen, reason: Reason }),
    z.strictObject({ carSaleId: z.uuid(), amountSen: AmountSen, reason: Reason }),
  ])
  .openapi("RefundRaiseBody");

export const refundRaiseRoute = createRoute({
  method: "post",
  path: "/api/admin/refund-requests",
  summary:
    "Ask the Owner to refund all or part of a collected Job (a Branch Manager, own Branch) or a completed car sale (Sales). The Lot the sale earned is frozen until it's decided.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(RefundRaiseBody) },
  responses: {
    201: { description: "Waiting for the Owner", ...json(RefundRequestView) },
    ...adminRefusals("No such Job or car sale"),
    409: problemResponse("The Job isn't collected or the sale isn't completed, or a request is already open on it"),
    422: problemResponse("More than the money paid less what's already been refunded"),
  },
});

export const RefundListQuery = z
  .strictObject({
    status: z.enum(REFUND_REQUEST_STATUSES).optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Defaults to 50" }),
  })
  .openapi("RefundListQuery");

export const RefundPage = z
  .strictObject({ refunds: z.array(RefundRequestView), nextCursor: z.string().nullable() })
  .openapi("RefundPage");

export const refundListRoute = createRoute({
  method: "get",
  path: "/api/admin/refund-requests",
  summary:
    "Refund Requests, newest first. The Owner sees every one, a Branch Manager their own Branch's Jobs, Sales the car sales.",
  security: [{ apiKey: [] }],
  request: { query: RefundListQuery },
  responses: {
    200: { description: "A page of Refund Requests", ...json(RefundPage) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or a role that never sees Refund Requests"),
  },
});

export const RefundApproveBody = z.strictObject({ password: Password }).openapi("RefundApproveBody");

export const refundApproveRoute = createRoute({
  method: "post",
  path: "/api/admin/refund-requests/{id}/approve",
  summary:
    "The Owner approves after re-entering their password: the money goes back newest payment first, the Points are clawed back, and a full refund returns spent Points and Vouchers and takes a sold car back into Stock.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(RefundApproveBody) },
  responses: {
    200: { description: "Approved", ...json(RefundRequestView) },
    ...adminRefusals("No such Refund Request"),
    403: problemResponse("Not the admin site, not the Owner, the Owner's own Customer, or a wrong password"),
    409: problemResponse("Already decided"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});

export const RefundRejectBody = z.strictObject({ password: Password, reason: Reason }).openapi("RefundRejectBody");

export const refundRejectRoute = createRoute({
  method: "post",
  path: "/api/admin/refund-requests/{id}/reject",
  summary: "The Owner rejects after re-entering their password, with a reason. The Lot is unfrozen.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(RefundRejectBody) },
  responses: {
    200: { description: "Rejected", ...json(RefundRequestView) },
    ...adminRefusals("No such Refund Request"),
    403: problemResponse("Not the admin site, not the Owner, the Owner's own Customer, or a wrong password"),
    409: problemResponse("Already decided"),
    429: problemResponse("Locked after too many wrong passwords"),
  },
});
