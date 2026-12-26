import { createRoute, z } from "@hono/zod-openapi";
import { PAYMENT_KINDS, PAYMENT_METHODS, PAYMENT_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { Myt } from "../shared.js";
import { BranchRef } from "./club.js";
import { CompanyRef } from "./rewards.js";

const Sen = z.number().int();
const Count = z.number().int().nonnegative();
const Day = z.iso.date();
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export const REPORT_MAX_DAYS = 366;
export const REPORT_MAX_MONTHS = 24;

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const daysApart = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;
const monthsApart = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

const From = Day.openapi({ description: "First MYT day, on the Demo Clock" });
const To = Day.openapi({ description: "Last MYT day, included" });

// from no later than to, and not too far apart
const ranged = <T extends z.ZodObject<{ from: z.ZodType<string>; to: z.ZodType<string> }>>(
  query: T,
  apart: (from: string, to: string) => number,
  most: number,
  unit: string,
) =>
  query
    .refine((q) => q.from <= q.to, { message: "from is after to", path: ["to"] })
    .refine((q) => apart(q.from, q.to) < most, { message: `Too many ${unit}`, path: ["to"] });

export const BranchReportQuery = ranged(
  z.strictObject({
    from: From,
    to: To,
    branchId: z
      .uuid()
      .optional()
      .openapi({ description: "Every Branch when left out, which only the Owner may ask for" }),
  }),
  daysApart,
  REPORT_MAX_DAYS,
  "days",
).openapi("BranchReportQuery");

export const GroupReportQuery = ranged(
  z.strictObject({ from: From, to: To }),
  daysApart,
  REPORT_MAX_DAYS,
  "days",
).openapi("GroupReportQuery");

export const MonthReportQuery = ranged(
  z.strictObject({ from: Month, to: Month.openapi({ description: "Last month, included" }) }),
  monthsApart,
  REPORT_MAX_MONTHS,
  "months",
).openapi("MonthReportQuery");

const AT_POINT_VALUE = "at RM0.05 a Point";

export const NoQuery = z.strictObject({}).openapi("NoQuery");

const Ranged = {
  from: Day,
  to: Day,
  asOf: Myt.openapi({ description: "The Demo Clock's now" }),
  live: z.boolean().openapi({ description: "Today is in the range, so its numbers are live and still moving" }),
};

// Today's takings

export const TakingsQuery = z
  .strictObject({
    branchId: z.uuid(),
    date: Day.optional().openapi({
      description: "A MYT day; today on the Demo Clock when left out. Front Desk may only ask for today.",
    }),
  })
  .openapi("TakingsQuery");

const TakingsSums = {
  paidSen: Count.openapi({ description: "Payments that stand, before refunds" }),
  refundedSen: Count,
  voidedSen: Count.openapi({ description: "Voided payments; never part of the money" }),
  netSen: Sen.openapi({ description: "paidSen less refundedSen" }),
};

export const TakingsLine = z
  .strictObject({
    channel: z.enum(["counter", "online"]),
    method: z.enum(PAYMENT_METHODS),
    ...TakingsSums,
  })
  .openapi("TakingsLine");

export const TakingsPayment = z
  .strictObject({
    id: z.uuid(),
    paidAt: Myt,
    kind: z.enum(PAYMENT_KINDS),
    channel: z.enum(["counter", "online"]),
    method: z.enum(PAYMENT_METHODS),
    amountSen: Count,
    status: z.enum(PAYMENT_STATUSES),
    netSen: Sen.openapi({ description: "What it adds to the day: less for a refund, nothing once voided" }),
    jobCode: z.string().nullable(),
    bookingCode: z.string().nullable(),
    voidReason: z.string().nullable(),
    replacesPaymentId: z.uuid().nullable().openapi({ description: "The voided payment this one was taken again for" }),
    replacedByPaymentId: z
      .uuid()
      .nullable()
      .openapi({ description: "The payment taken again after this one was voided" }),
    refundsPaymentId: z.uuid().nullable(),
  })
  .openapi("TakingsPayment");

export const Takings = z
  .strictObject({
    branch: BranchRef,
    date: Day,
    asOf: Myt.openapi({ description: "The Demo Clock's now" }),
    lines: z.array(TakingsLine).openapi({ description: "Every counter and online method, in order, zeros included" }),
    payments: z.array(TakingsPayment).openapi({ description: "Oldest first; empty means no payments yet" }),
    totals: z.strictObject(TakingsSums),
  })
  .openapi("Takings");

// Payments reconciled

const ReconciledSums = {
  paidSen: Count.openapi({ description: "Payments that stand, before refunds" }),
  refundedSen: Count,
  netSen: Sen.openapi({ description: "paidSen less refundedSen" }),
  voidedSen: Count.openapi({ description: "Voided payments; never part of the money" }),
  replacementSen: Count.openapi({ description: "Payments taken again after a void; already in paidSen" }),
};

const ReconciledMethod = z.strictObject({ method: z.enum(PAYMENT_METHODS), ...ReconciledSums });

export const VoidedPayment = z
  .strictObject({
    jobCode: z.string().nullable(),
    voided: z.strictObject({
      id: z.uuid(),
      paidAt: Myt,
      method: z.enum(PAYMENT_METHODS),
      amountSen: Count,
      reason: z.string(),
      voidedBy: z.string().nullable(),
      approvedBy: z.string().nullable(),
    }),
    replacement: z
      .strictObject({
        id: z.uuid(),
        paidAt: Myt,
        method: z.enum(PAYMENT_METHODS),
        amountSen: Count,
        status: z.enum(PAYMENT_STATUSES),
      })
      .nullable()
      .openapi({ description: "Null until the payment is taken again" }),
  })
  .openapi("VoidedPayment");

export const PaymentsReport = z
  .strictObject({
    ...Ranged,
    branches: z.array(
      z.strictObject({
        branch: BranchRef,
        methods: z.array(ReconciledMethod).openapi({ description: "Methods with any money, in order" }),
        totals: z.strictObject(ReconciledSums),
        voids: z.array(VoidedPayment).openapi({ description: "Oldest first, each next to its replacement" }),
      }),
    ),
    methods: z.array(ReconciledMethod).openapi({ description: "The Branches above together, by method" }),
    totals: z.strictObject(ReconciledSums).openapi({ description: "The Branches above together" }),
    noBranch: z
      .strictObject({ methods: z.array(ReconciledMethod), totals: z.strictObject(ReconciledSums) })
      .nullable()
      .openapi({ description: "Money with no Branch, such as car sales; only across every Branch" }),
  })
  .openapi("PaymentsReport");

// No-shows

const NoShowSums = { noShows: Count, depositsKeptSen: Count, depositsRefundedSen: Count };

export const NoShowsReport = z
  .strictObject({
    ...Ranged,
    branches: z.array(z.strictObject({ branch: BranchRef, ...NoShowSums })),
    totals: z.strictObject(NoShowSums),
  })
  .openapi("NoShowsReport");

// WG Club, for the whole group

export const CrossCompanyReport = z
  .strictObject({
    ...Ranged,
    flows: z
      .array(z.strictObject({ from: CompanyRef, to: CompanyRef, points: Count, sen: Count }))
      .openapi({ description: "Points from one Company's Lots spent at the other, every direction, zeros included" }),
  })
  .openapi("CrossCompanyReport");

const PointsSums = { issued: Count, spent: Count, expired: Count, clawedBack: Count };

export const PointsMonthlyReport = z
  .strictObject({
    from: Month,
    to: Month,
    asOf: Ranged.asOf,
    live: Ranged.live,
    months: z.array(z.strictObject({ month: Month, ...PointsSums })),
    totals: z.strictObject(PointsSums),
  })
  .openapi("PointsMonthlyReport");

export const PointsLiabilityReport = z
  .strictObject({
    asOf: Ranged.asOf,
    companies: z
      .array(z.strictObject({ company: CompanyRef, points: Count, sen: Count }))
      .openapi({ description: `Unspent Points in each Company's Lots, ${AT_POINT_VALUE}` }),
    totals: z.strictObject({ points: Count, sen: Count }),
  })
  .openapi("PointsLiabilityReport");

export const PointsDebtReport = z
  .strictObject({
    asOf: Ranged.asOf,
    customers: Count.openapi({ description: "Customers in Points Debt" }),
    points: Count,
    sen: Count.openapi({ description: `The Points ${AT_POINT_VALUE}` }),
  })
  .openapi("PointsDebtReport");

// routes

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, a role without this Report, or another Branch"),
};

export const takingsRoute = createRoute({
  method: "get",
  path: "/api/admin/reports/takings",
  summary: "A Branch's payments for one day by method, voids and refunds included, queried live",
  security: [{ apiKey: [] }],
  request: { query: TakingsQuery },
  responses: {
    200: { description: "Takings", ...json(Takings) },
    ...refusals,
    403: problemResponse("Not the admin site, another Branch, or a day other than today for Front Desk"),
    404: problemResponse("No such Branch"),
  },
});

const noBranch = { 404: problemResponse("No such Branch") };

const report = <Q extends z.ZodObject, R extends z.ZodType, E extends object = object>(
  path: string,
  summary: string,
  query: Q,
  schema: R,
  extra: E = {} as E,
) =>
  createRoute({
    method: "get",
    path: `/api/admin/reports/${path}`,
    summary,
    security: [{ apiKey: [] }],
    request: { query },
    responses: { 200: { description: "The Report", ...json(schema) }, ...refusals, ...extra },
  });

const LIVE = "Past days from the daily rollups, today live.";

export const paymentsReportRoute = report(
  "payments",
  `Payments reconciled by Branch and method, voids next to their replacements. ${LIVE}`,
  BranchReportQuery,
  PaymentsReport,
  noBranch,
);

export const noShowsReportRoute = report(
  "no-shows",
  `No-shows and the Deposits kept or refunded, by Branch. ${LIVE}`,
  BranchReportQuery,
  NoShowsReport,
  noBranch,
);

export const crossCompanyReportRoute = report(
  "cross-company",
  `Points spent at one Company from the other's Lots, both ways. Owner only. ${LIVE}`,
  GroupReportQuery,
  CrossCompanyReport,
);

export const pointsMonthlyReportRoute = report(
  "points-monthly",
  `Points issued, spent, expired and clawed back each month. Owner only. ${LIVE}`,
  MonthReportQuery,
  PointsMonthlyReport,
);

export const pointsLiabilityReportRoute = report(
  "points-liability",
  `Outstanding Points liability per Company now, ${AT_POINT_VALUE}. Owner only.`,
  NoQuery,
  PointsLiabilityReport,
);

export const pointsDebtReportRoute = report(
  "points-debt",
  "The Points Debt outstanding now. Owner only.",
  NoQuery,
  PointsDebtReport,
);

const exportRoute = <Q extends z.ZodObject, E extends object = object>(
  path: string,
  summary: string,
  query: Q,
  extra: E = {} as E,
) =>
  createRoute({
    method: "get",
    path: `/api/admin/reports/${path}/export`,
    summary: `${summary} Owner only, finished days only, read from the daily rollups. Every export is audited.`,
    security: [{ apiKey: [] }],
    request: { query },
    responses: {
      200: {
        description: "A CSV file, amounts in RM",
        content: { "text/csv": { schema: z.string() } },
      },
      ...refusals,
      403: problemResponse("Not the admin site, or not the Owner"),
      422: problemResponse("The range reaches today or later, which isn't rolled up yet"),
      ...extra,
    },
  });

export const paymentsExportRoute = exportRoute("payments", "Payments reconciled, as CSV.", BranchReportQuery, noBranch);
export const noShowsExportRoute = exportRoute(
  "no-shows",
  "No-shows and Deposits, as CSV.",
  BranchReportQuery,
  noBranch,
);
export const crossCompanyExportRoute = exportRoute("cross-company", "Cross-company Points, as CSV.", GroupReportQuery);
export const pointsMonthlyExportRoute = exportRoute("points-monthly", "Monthly Points, as CSV.", MonthReportQuery);
