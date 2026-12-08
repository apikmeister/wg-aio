import { createRoute, z } from "@hono/zod-openapi";
import { CHECKOUT_STATUSES, ONLINE_METHODS, TIERS, VOUCHER_KINDS } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { IdParams } from "../shared.js";
import { Translated } from "./public.js";

// Points go in steps of `step`, at least `min` at a time
export const PointsRule = z
  .strictObject({ step: z.number().int(), min: z.number().int(), senPerPoint: z.number().int() })
  .openapi("PointsRule");

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

export const BillLine = z
  .strictObject({
    serviceId: z.uuid().nullable(),
    quotationLineId: z.uuid().nullable(),
    name: Translated.nullable(),
    customDescription: z.string().nullable(),
    priceSen: z.number().int(),
    // catalogue Services only
    tierDiscountable: z.boolean(),
  })
  .openapi("BillLine");

export const BillVoucher = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(VOUCHER_KINDS),
    name: Translated.nullable(),
    covers: z.union([z.strictObject({ valueSen: z.number().int() }), z.strictObject({ serviceId: z.uuid() })]),
    expiresAt: z.iso.datetime(),
    // what it takes off this bill
    valueSen: z.number().int(),
    // the most Points allowed with this Voucher applied
    maxPoints: z.number().int(),
  })
  .openapi("BillVoucher");

export const JobBill = z
  .strictObject({
    jobId: z.uuid(),
    jobCode: z.string(),
    lines: z.array(BillLine),
    subtotalSen: z.number().int(),
    tier: z.enum(TIERS),
    tierDiscountPct: z.number().int(),
    tierDiscountSen: z.number().int(),
    afterDiscountSen: z.number().int(),
    // the Customer's Vouchers that can be used on this bill
    vouchers: z.array(BillVoucher),
    // the one Voucher already used on this Job, if any
    voucherUsed: z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable(),
    spendablePoints: z.number().int(),
    pointsDebt: z.boolean(),
    // without a Voucher; 0 when no Points can be spent
    maxPoints: z.number().int(),
    pointsSpent: z.number().int(),
    pointsSpentValueSen: z.number().int(),
    pointsRule: PointsRule,
    depositPaidSen: z.number().int(),
    balancePaidSen: z.number().int(),
    amountDueSen: z.number().int(),
    // the Voucher and Points asked about in the query, priced by the paying rules; nothing is spent
    chosen: z.strictObject({
      voucher: z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable(),
      points: z.number().int(),
      pointsValueSen: z.number().int(),
      amountDueSen: z.number().int(),
    }),
  })
  .openapi("JobBill");

export const BillChoiceQuery = z
  .strictObject({
    voucherId: z.uuid().optional(),
    points: z.coerce.number().int().min(0).max(10_000_000).optional(),
  })
  .openapi("BillChoiceQuery");

export const JobCheckoutBody = z
  .strictObject({
    voucherId: z.uuid().optional(),
    points: z.number().int().min(0).max(10_000_000).openapi({ description: "0, or steps of 20 from 100" }),
  })
  .openapi("JobCheckoutBody");

export const JobCheckout = z
  .strictObject({
    id: z.uuid(),
    jobId: z.uuid(),
    amountSen: z.number().int(),
    status: z.enum(CHECKOUT_STATUSES),
    // the Points stay on hold until then
    expiresAt: z.iso.datetime(),
    secondsLeft: z.number().int(),
    methods: z.array(z.enum(ONLINE_METHODS)),
    points: z.number().int(),
    pointsValueSen: z.number().int(),
    voucher: z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable(),
  })
  .openapi("JobCheckout");

// Points and a Voucher that cover everything are spent at once, with no payment page
export const JobCheckoutCovered = z
  .strictObject({
    jobId: z.uuid(),
    fullyCovered: z.literal(true),
    points: z.number().int(),
    pointsValueSen: z.number().int(),
    voucher: z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable(),
  })
  .openapi("JobCheckoutCovered");

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the club site"),
  404: problemResponse("No such Job, or not this Customer's"),
};

export const jobBillRoute = createRoute({
  method: "get",
  path: "/api/club/jobs/{id}/bill",
  summary:
    "The bill for one of the Customer's Ready Jobs: the Tier discount on catalogue Services, usable Vouchers, spendable Points, the most Points allowed, the Deposit paid and the amount due",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: BillChoiceQuery },
  responses: {
    200: ok("The bill", JobBill),
    ...refusals,
    409: problemResponse("The Job isn't Ready"),
    422: problemResponse("A Voucher or Points the paying rules refuse"),
  },
});

export const jobCheckoutRoute = createRoute({
  method: "post",
  path: "/api/club/jobs/{id}/checkout",
  summary:
    "Choose a Voucher and Points for a Ready Job's bill. The Points go on hold for 15 minutes, soonest expiry first, and the amount still due goes to the mock payment page. Starting again replaces an open checkout. When the Points and Voucher cover everything they are spent straight away.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobCheckoutBody) },
  responses: {
    200: ok("Fully covered: the Points are spent and the Voucher used, nothing is left to pay", JobCheckoutCovered),
    201: ok("The checkout", JobCheckout),
    ...refusals,
    409: problemResponse("The Job isn't Ready, or nothing is left to pay"),
    422: problemResponse(
      "Points not in steps of 20 from 100, more than spendable or than the bill, Points Debt, or a Voucher that can't be used here",
    ),
  },
});
