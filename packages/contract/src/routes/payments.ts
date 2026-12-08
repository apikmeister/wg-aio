import { createRoute, z } from "@hono/zod-openapi";
import { COUNTER_METHODS, PAYMENT_CHANNELS, PAYMENT_KINDS, PAYMENT_METHODS, PAYMENT_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams } from "../shared.js";
import { SetPinBody } from "./auth.js";
import { BillChoiceQuery, BillVoucher, JobBill } from "./bill.js";
import { AdminJob } from "./jobs.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

export const JobPayment = z
  .strictObject({
    id: z.uuid(),
    kind: z.enum(PAYMENT_KINDS),
    channel: z.enum(PAYMENT_CHANNELS),
    method: z.enum(PAYMENT_METHODS),
    amountSen: z.number().int(),
    status: z.enum(PAYMENT_STATUSES),
    paidAt: z.iso.datetime(),
    voidReason: z.string().nullable(),
  })
  .openapi("JobPayment");

export const AdminJobBill = z
  .strictObject({
    bill: JobBill,
    // the Deposit, balance payments and refunds, voided ones included
    payments: z.array(JobPayment),
    // what's due for the choice, less the payments typed so far; below 0 when they come to more
    leftToPaySen: z.number().int(),
  })
  .openapi("AdminJobBill");

export const CounterBillQuery = BillChoiceQuery.extend({
  paying: z
    .preprocess(
      (v) => (typeof v === "string" ? [v] : v),
      z.array(z.coerce.number().int().min(1).max(100_000_000)).max(5),
    )
    .optional(),
}).openapi("CounterBillQuery");

export const CounterCheckoutBody = z
  .strictObject({
    // the token in the Voucher's QR
    voucherToken: z.string().trim().min(1).max(200).optional(),
    points: z.number().int().min(0).max(10_000_000).openapi({ description: "0, or steps of 20 from 100" }),
    // split allowed; together they must come to exactly what the server says is due
    payments: z
      .array(z.strictObject({ method: z.enum(COUNTER_METHODS), amountSen: z.number().int().min(1).max(100_000_000) }))
      .max(5),
  })
  .openapi("CounterCheckoutBody");

export const CounterCheckout = z
  .strictObject({
    jobId: z.uuid(),
    points: z.number().int(),
    pointsValueSen: z.number().int(),
    voucher: z.strictObject({ id: z.uuid(), valueSen: z.number().int() }).nullable(),
    payments: z.array(JobPayment),
  })
  .openapi("CounterCheckout");

export const VoucherScanBody = z
  .strictObject({ voucherToken: CounterCheckoutBody.shape.voucherToken.unwrap() })
  .openapi("VoucherScanBody");

export const PaymentVoidBody = z
  .strictObject({
    approverLoginId: z.uuid(),
    pin: SetPinBody.shape.pin,
    reason: z.string().trim().min(1).max(500),
  })
  .openapi("PaymentVoidBody");

const jobRefusals = adminRefusals("No such Job");

export const adminJobBillRoute = createRoute({
  method: "get",
  path: "/api/admin/jobs/{id}/bill",
  summary:
    "A Ready Job's bill at the counter with its payments, priced for a picked Voucher and Points, and what's left after the payments typed so far",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: CounterBillQuery },
  responses: {
    200: ok("The bill", AdminJobBill),
    ...jobRefusals,
    409: problemResponse("The Job isn't Ready"),
    422: problemResponse("A Voucher or Points the paying rules refuse"),
  },
});

export const voucherScanRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/voucher-scan",
  summary:
    "Check a scanned Voucher QR against a Ready Job's bill before paying: what it takes off and the most Points allowed with it. Nothing is used yet.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(VoucherScanBody) },
  responses: {
    200: ok("The Voucher as it applies to this bill", BillVoucher),
    ...jobRefusals,
    409: problemResponse("The Job isn't Ready"),
    422: problemResponse("No such Voucher, not this Customer's, not usable on this bill, or one is already used"),
  },
});

export const counterCheckoutRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/counter-checkout",
  summary:
    "Take payment at the counter: one Voucher, Points spent soonest expiry first, and DuitNow QR, debit or credit card payments that add up exactly to what's due. An open online checkout for the Job ends first.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(CounterCheckoutBody) },
  responses: {
    201: ok("Paid", CounterCheckout),
    ...jobRefusals,
    409: problemResponse("The Job isn't Ready, nothing is left to pay, or another request got there first"),
    422: problemResponse(
      "Points not in steps of 20 from 100, more than spendable or than the bill, Points Debt, a Voucher that can't be used here, or payments that don't add up to what's due",
    ),
  },
});

export const paymentVoidRoute = createRoute({
  method: "post",
  path: "/api/admin/payments/{id}/void",
  summary:
    "Void a Job's balance payment with a Manager PIN, before the Job is Collected. The approver is a Branch Manager of the Job's Branch or the Owner.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(PaymentVoidBody) },
  responses: {
    200: ok("The voided payment", JobPayment),
    ...adminRefusals("No such payment on a Job"),
    403: problemResponse(
      "Outside the actor's Branch or role, the actor's own Customer, the Job is Collected, or the PIN is wrong, locked or not a manager's for this Branch",
    ),
    409: problemResponse("Already voided, not a balance payment, or the Job is cancelled"),
  },
});

export const jobCollectRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/collect",
  summary:
    "Hand the car back. The Job must be Ready and its bill covered exactly by money paid, Points and the Voucher. PPF and window film lines get a 5-year Warranty.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("The Job isn't Ready, the bill isn't fully paid, or another request moved it first"),
  },
});
