import { createRoute, z } from "@hono/zod-openapi";
import { AGREED_WORK_STATUSES, JOB_STEPS, PHOTO_PURPOSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { AddOnRules, BookableService } from "./booking.js";
import { IdParams } from "../shared.js";
import { AdminJob } from "./jobs.js";
import { BranchRef } from "./club.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const JobVehicle = z.strictObject({
  id: z.uuid(),
  plate: z.string().nullable(),
  make: z.string().nullable(),
  model: z.string().nullable(),
});

// a clean photo with a link that lasts 5 minutes
export const JobPhoto = z
  .strictObject({
    id: z.uuid(),
    purpose: z.enum(PHOTO_PURPOSES),
    url: z.url(),
    expiresAt: z.iso.datetime(),
  })
  .openapi("JobPhoto");

export const CheckInJob = z
  .strictObject({
    job: AdminJob,
    bookingCode: z.string().nullable(),
    customer: z.strictObject({ id: z.uuid(), name: z.string() }),
    vehicle: JobVehicle,
    // the before photos
    photos: z.array(JobPhoto),
    // what the Agreed Work can hold, priced for the Job's Size Class
    services: z.array(BookableService),
    addOnRules: AddOnRules,
    // the active Detailers of the Job's Branch
    detailers: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
  })
  .openapi("CheckInJob");

export const checkInJobRoute = createRoute({
  method: "get",
  path: "/api/admin/jobs/{id}/check-in",
  summary: "One Job as the check-in screen shows it: before photos, the Services to add, and who can take it",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job at check-in", CheckInJob),
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, outside the actor's Branch or role, or the actor's own Customer"),
    404: problemResponse("No such Job"),
  },
});

export const ClubJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    // with its contact, for Call and WhatsApp
    branch: BranchRef.extend({ phone: z.string(), whatsapp: z.string() }),
    vehicle: JobVehicle,
    readyAround: z.iso.datetime(),
    // each step reached so far, oldest first
    steps: z.array(z.strictObject({ step: z.enum(JOB_STEPS), at: z.iso.datetime() })),
    detailerName: z.string().nullable(),
    agreedWork: z.strictObject({
      version: z.number().int(),
      status: z.enum(AGREED_WORK_STATUSES),
      awaitingCustomer: z.boolean(),
    }),
    // before and after photos
    photos: z.array(JobPhoto),
    // the agreed Services that can be booked again, by code
    serviceCodes: z.array(z.string()),
    // once collected: what was paid, net of refunds, and the Points it earned
    receipt: z.strictObject({ paidSen: z.number().int(), pointsEarned: z.number().int() }).nullable(),
  })
  .openapi("ClubJob");

export const clubJobRoute = createRoute({
  method: "get",
  path: "/api/club/jobs/{id}",
  summary: "One of the Customer's Jobs as it goes: the steps so far, the Detailer and the photos",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job", ClubJob),
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the club site"),
    404: problemResponse("No such Job, or not this Customer's"),
  },
});
