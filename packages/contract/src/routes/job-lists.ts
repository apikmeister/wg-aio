import { createRoute, z } from "@hono/zod-openapi";
import { JOB_STEPS } from "../enums.js";
import { SEARCH_MAX, SEARCH_MIN } from "../limits.js";
import { problemResponse } from "../problem.js";
import { Myt } from "../shared.js";
import { BoardJobStep } from "./board.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

export const JobListItem = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    start: Myt,
    end: Myt,
    bay: z.strictObject({ id: z.uuid(), code: z.string() }),
    vehicle: z.strictObject({
      make: z.string().nullable(),
      model: z.string().nullable(),
      plate: z.string().nullable(),
    }),
    customer: z.strictObject({
      firstName: z.string(),
      name: z.string().nullable().openapi({ description: "The full name; null for a Detailer. Never a phone." }),
    }),
    detailer: z.strictObject({ id: z.uuid(), name: z.string() }).nullable(),
    openProblem: z.boolean().openapi({ description: "A Problem was reported that nobody has marked as handled" }),
  })
  .openapi("JobListItem");

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, a role that never sees Jobs, or another Branch"),
  404: problemResponse("No such Branch"),
};

export const TodayJobsQuery = z
  .strictObject({ branchId: z.uuid(), step: BoardJobStep.optional() })
  .openapi("TodayJobsQuery");

export const TodayJobs = z
  .strictObject({
    date: z.iso.date().openapi({ description: "Today, a MYT calendar day on the Demo Clock" }),
    counts: z
      .record(BoardJobStep, z.number().int())
      .openapi({ description: "Today's Jobs per step, whatever the step filter" }),
    jobs: z.array(JobListItem).openapi({ description: "By start time. A Detailer gets only their own." }),
  })
  .openapi("TodayJobs");

export const todayJobsRoute = createRoute({
  method: "get",
  path: "/api/admin/today",
  summary: "One Branch's Jobs whose Bay time falls today, by step, for phones. Cancelled Jobs are left out.",
  security: [{ apiKey: [] }],
  request: { query: TodayJobsQuery },
  responses: { 200: { description: "Today's Jobs", ...json(TodayJobs) }, ...refusals },
});

export const JobListQuery = z
  .strictObject({
    branchId: z.uuid(),
    step: z.enum(JOB_STEPS).optional(),
    problem: z.literal("open").optional().openapi({ description: "Only Jobs with a Problem still open" }),
    from: z.iso.date().optional().openapi({ description: "First MYT day the Job starts on" }),
    to: z.iso.date().optional().openapi({ description: "Last MYT day the Job starts on" }),
    q: z.string().trim().min(SEARCH_MIN).max(SEARCH_MAX).optional().openapi({
      description: "Part of the Customer's name, their phone number, or the start of the plate. Not for Detailers.",
    }),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Defaults to 25" }),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from is after to", path: ["to"] })
  .openapi("JobListQuery");

export const JobListPage = z
  .strictObject({ jobs: z.array(JobListItem), nextCursor: z.string().nullable() })
  .openapi("JobListPage");

export const jobListRoute = createRoute({
  method: "get",
  path: "/api/admin/jobs",
  summary:
    "One Branch's Jobs, latest start first, a page at a time, optionally searched. A Detailer gets only their own and can't search.",
  security: [{ apiKey: [] }],
  request: { query: JobListQuery },
  responses: {
    200: { description: "A page of Jobs", ...json(JobListPage) },
    ...refusals,
    403: problemResponse("Not the admin site, a role that never sees Jobs, another Branch, or a Detailer searching"),
  },
});
