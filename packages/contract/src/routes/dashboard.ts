import { createRoute, z } from "@hono/zod-openapi";
import { JOB_STEPS, PAYMENT_METHODS, TIERS } from "../enums.js";
import { problemResponse } from "../problem.js";

const Sen = z.number().int();
const Count = z.number().int().nonnegative();
const Day = z.iso.date();
const Month = z.string().regex(/^\d{4}-\d{2}$/);

// by payment method; sen is net of refunds and leaves voided payments out
const Takings = z.array(
  z.strictObject({
    method: z.enum(PAYMENT_METHODS),
    sen: Sen,
    paidSen: Count.openapi({ description: "Payments that stand, before refunds" }),
    refundedSen: Count,
    voidedSen: Count,
    replacementSen: Count,
  }),
);

const BayUsePercent = Count.nullable().openapi({
  description: "Booked Bay minutes over open Bay minutes, rounded to a whole percent; null when no Bay was open",
});

const DayBranch = z.strictObject({
  branchId: z.uuid(),
  closed: z.boolean().openapi({ description: "Shut all day, by its opening hours or a closed date" }),
  bookings: Count,
  jobsCollected: Count,
  bayMinutesBooked: Count,
  bayMinutesOpen: Count,
  bayUsePercent: BayUsePercent,
  takings: Takings,
  netSen: Sen.openapi({ description: "The day's takings at this Branch, every method together" }),
});

export const DashboardDay = z
  .strictObject({
    date: Day,
    branches: z.array(DayBranch),
    noBranch: z.strictObject({ takings: Takings, netSen: Sen }).describe("Payments with no Branch, such as car sales"),
    netSen: Sen.openapi({ description: "Every Branch and the payments with no Branch together" }),
  })
  .openapi("DashboardDay");

const PointsFlows = z.strictObject({ issued: Count, spent: Count, expired: Count, clawedBack: Count });

export const Dashboard = z
  .strictObject({
    // the Demo Clock's now
    asOf: z.iso.datetime(),
    branches: z.array(z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() })),
    today: DashboardDay.describe("Live"),
    yesterday: DashboardDay.describe("From the daily rollups"),
    noShows: z.strictObject({
      from: Day,
      to: Day,
      branches: z.array(
        z.strictObject({ branchId: z.uuid(), noShows: Count, depositsKeptSen: Sen, depositsRefundedSen: Sen }),
      ),
    }),
    pointsOwed: z.strictObject({
      companies: z.array(
        z.strictObject({ companyId: z.uuid(), code: z.string(), name: z.string(), points: Count, sen: Sen }),
      ),
      flows: z.array(z.strictObject({ from: z.string(), to: z.string(), points: Count })),
    }),
    revenue: z.strictObject({
      months: z.array(
        z.strictObject({
          month: Month,
          sen: Sen.openapi({ description: "Every Branch together" }),
          branches: z.array(
            z.strictObject({
              branchId: z.uuid(),
              sen: Sen,
              jobs: Count,
              services: z.array(z.strictObject({ code: z.string(), sen: Sen })),
            }),
          ),
        }),
      ),
      totals: z
        .strictObject({ sen: Sen, branches: z.array(z.strictObject({ branchId: z.uuid(), sen: Sen })) })
        .openapi({ description: "The months above together" }),
    }),
    baysAndJobs: z.strictObject({
      month: Month,
      branches: z.array(
        z.strictObject({
          branchId: z.uuid(),
          bayMinutesBooked: Count,
          bayMinutesOpen: Count,
          bayUsePercent: BayUsePercent,
          jobsCollected: Count,
          // Jobs not yet collected, by step
          open: z.array(z.strictObject({ step: z.enum(JOB_STEPS), jobs: Count })),
        }),
      ),
    }),
    customers: z.strictObject({
      month: Month,
      new: Count,
      returning: Count,
      perTier: z.strictObject({ silver: Count, gold: Count, platinum: Count, black: Count }),
      top: z.array(z.strictObject({ customerId: z.uuid(), name: z.string(), tier: z.enum(TIERS), paidSen: Sen })),
    }),
    club: z.strictObject({
      month: Month,
      thisMonth: PointsFlows,
      sinceStart: PointsFlows,
      outstanding: z.strictObject({ points: Count, sen: Sen }),
    }),
    showroom: z.strictObject({
      listings: z.strictObject({ draft: Count, available: Count, reserved: Count, sold: Count }),
      stockValueSen: Sen,
      openEnquiries: Count,
      months: z.array(z.strictObject({ month: Month, sales: Count, sen: Sen })),
    }),
  })
  .openapi("Dashboard");

export const DashboardQuery = z.strictObject({}).openapi("DashboardQuery");

export const dashboardRoute = createRoute({
  method: "get",
  path: "/api/admin/dashboard",
  summary: "The Owner dashboard: past days from the daily rollups, today live",
  security: [{ apiKey: [] }],
  request: { query: DashboardQuery },
  responses: {
    200: { description: "Dashboard", content: { "application/json": { schema: Dashboard } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the Owner"),
  },
});
