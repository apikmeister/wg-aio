import { createRoute, z } from "@hono/zod-openapi";
import {
  AGREED_WORK_APPROVALS,
  AGREED_WORK_STATUSES,
  BOOKING_KINDS,
  BOOKING_SOURCES,
  DETAILER_STAGES,
  JOB_STEPS,
  PHOTO_PURPOSES,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { Phone } from "./auth.js";
import { Translated } from "./public.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const MAX_LINE_SEN = 10_000_000;
const MAX_LINE_MIN = 30 * 24 * 60;

export const AgreedWorkLine = z
  .strictObject({
    serviceId: z.uuid().nullable(),
    quotationLineId: z.uuid().nullable(),
    // the Service's name, or the Quotation line's description
    name: Translated.nullable(),
    customDescription: z.string().nullable(),
    priceSen: z.number().int(),
    durationMin: z.number().int(),
    tierDiscountable: z.boolean(),
  })
  .openapi("AgreedWorkLine");

export const AgreedWork = z
  .strictObject({
    version: z.number().int(),
    status: z.enum(AGREED_WORK_STATUSES),
    approval: z.enum(AGREED_WORK_APPROVALS).nullable(),
    decidedAt: z.iso.datetime().nullable().openapi({ description: "When it was agreed or declined" }),
    // before the Tier discount
    totalSen: z.number().int(),
    bookedTotalSen: z.number().int(),
    // sent to the Customer, waiting for their decision
    awaitingCustomer: z.boolean(),
    lines: z.array(AgreedWorkLine),
  })
  .openapi("AgreedWork");

export const AdminJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    branchId: z.uuid(),
    bookingId: z.uuid().nullable(),
    customerId: z.uuid(),
    vehicleId: z.uuid(),
    sizeClass: z.enum(SIZE_CLASSES),
    mileageKm: z.number().int(),
    damageNotes: z.string().nullable(),
    assignedDetailerId: z.uuid().nullable(),
    agreedWork: AgreedWork,
  })
  .openapi("AdminJob");

export const CheckInBody = z
  .strictObject({
    mileageKm: z.number().int().min(0).max(2_000_000),
    damageNotes: z.string().trim().min(1).max(2000).optional(),
    // a correction to the Vehicle's Size Class
    sizeClass: z.enum(SIZE_CLASSES).optional(),
    // the Customer accepted these Booking Terms at the counter
    termsAcceptedVersion: z.number().int().positive().optional(),
    // a held Ownership Transfer of this Vehicle, confirmed after seeing the registration card
    confirmTransferId: z.uuid().optional(),
  })
  .openapi("CheckInBody");

// what was typed at check-in, put right before work starts
export const CheckInEditBody = z
  .strictObject({
    mileageKm: z.number().int().min(0).max(2_000_000),
    damageNotes: z.string().trim().min(1).max(2000).nullable(),
  })
  .openapi("CheckInEditBody");

// catalogue and Quotation lines are priced by the server; only a custom line carries a price
export const AgreedWorkLineInput = z
  .union([
    z.strictObject({ serviceId: z.uuid() }),
    z.strictObject({ quotationLineId: z.uuid() }),
    z.strictObject({
      customDescription: z.string().trim().min(1).max(200),
      priceSen: z.number().int().min(0).max(MAX_LINE_SEN),
      durationMin: z.number().int().min(0).max(MAX_LINE_MIN),
    }),
  ])
  .openapi("AgreedWorkLineInput");

const listedOnce = (lines: z.infer<typeof AgreedWorkLineInput>[]) => {
  const ids = lines.flatMap((l) =>
    "serviceId" in l ? [l.serviceId] : "quotationLineId" in l ? [l.quotationLineId] : [],
  );
  return new Set(ids).size === ids.length;
};

export const AgreedWorkBody = z
  .strictObject({ lines: z.array(AgreedWorkLineInput).min(1).max(20) })
  .refine((b) => listedOnce(b.lines), { message: "A line is listed twice", path: ["lines"] })
  .openapi("AgreedWorkBody");

export const AgreedWorkSendBody = z
  .strictObject({ mode: z.enum(["send_to_customer", "confirmed_in_person"]) })
  .openapi("AgreedWorkSendBody");

export const JobCancelBody = z.strictObject({ reason: z.enum(["agreed_work_declined"]) }).openapi("JobCancelBody");

export const JobAssignBody = z.strictObject({ detailerLoginId: z.uuid() }).openapi("JobAssignBody");

export const ClubAgreedWork = AgreedWork.extend({
  jobId: z.uuid(),
  jobCode: z.string(),
  // what was booked, at the booked prices, to show what changed
  bookedLines: z.array(AgreedWorkLine),
  damageNotes: z.string().nullable(),
}).openapi("ClubAgreedWork");

export const AgreedWorkDecisionBody = z
  .strictObject({ decision: z.enum(["agree", "decline"]) })
  .openapi("AgreedWorkDecisionBody");

const VersionParams = IdParams.extend({
  version: z.coerce
    .number()
    .int()
    .min(1)
    .max(32767)
    .openapi({ param: { name: "version", in: "path" } }),
});

const jobRefusals = adminRefusals("No such Job");

export const CheckInLookupBody = z
  .union([
    z.strictObject({ branchId: z.uuid(), qrToken: z.string().min(1).max(200) }),
    z.strictObject({ branchId: z.uuid(), phone: Phone }),
    z.strictObject({ branchId: z.uuid(), plate: z.string().trim().min(2).max(20) }),
  ])
  .openapi("CheckInLookupBody");

export const CheckInMatch = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    kind: z.enum(BOOKING_KINDS),
    source: z.enum(BOOKING_SOURCES),
    start: z.iso.datetime(),
    readyAt: z.iso.datetime(),
    // in full: Front Desk calls the Customer about their own Branch's Bookings
    customer: z.strictObject({ id: z.uuid(), name: z.string(), phone: z.string() }),
    vehicle: z.strictObject({
      id: z.uuid(),
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
    bay: z.strictObject({ id: z.uuid(), code: z.string() }),
    services: z.array(Translated).openapi({ description: "What the car is booked in for, in the Booking's order" }),
    totalSen: z.number().int().openapi({ description: "Those lines at the prices booked, before any Tier discount" }),
    // the Booking Terms version Front Desk must tick at check-in, if any
    termsToAccept: z.number().int().nullable(),
    // plates other Customers added that wait for Front Desk to confirm the transfer
    heldTransfers: z.array(
      z.strictObject({ id: z.uuid(), toCustomer: z.strictObject({ id: z.uuid(), name: z.string() }) }),
    ),
  })
  .openapi("CheckInMatch");

export const CheckInLookup = z.strictObject({ bookings: z.array(CheckInMatch) }).openapi("CheckInLookup");

export const checkInLookupRoute = createRoute({
  method: "post",
  path: "/api/admin/checkin/lookup",
  summary: "Find today's confirmed Bookings at a Branch by the Member App QR, the Customer's phone or the plate",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(CheckInLookupBody) },
  responses: {
    200: ok("Matching Bookings", CheckInLookup),
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse(
      "Not the admin site, outside the actor's Branch or role, or the QR is the actor's own Customer's",
    ),
  },
});

export const checkInRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings/{id}/check-in",
  summary:
    "Check a confirmed Booking in on its day. It becomes a Job, with Agreed Work v1 proposed from the booked lines at the corrected Size Class.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(CheckInBody) },
  responses: {
    201: ok("The Job", AdminJob),
    ...jobRefusals,
    404: problemResponse("No such Booking"),
    409: problemResponse("The Booking isn't confirmed, or the transfer was confirmed by another request"),
    422: problemResponse(
      "The Booking isn't today, the current Booking Terms weren't accepted, or the transfer isn't held for this Vehicle",
    ),
  },
});

export const checkInEditRoute = createRoute({
  method: "put",
  path: "/api/admin/jobs/{id}/check-in",
  summary: "Correct the mileage or damage notes taken at check-in, before work starts",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(CheckInEditBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("The Job is past check-in"),
  },
});

export const checkInUndoRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/check-in/undo",
  summary:
    "Take back a wrong check-in before its Agreed Work is sent. The Job and its photos go, and the Booking is confirmed again with its Bay time. Not for a Walk-in, which has no Booking.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Booking", z.strictObject({ bookingId: z.uuid() })),
    ...jobRefusals,
    409: problemResponse("The Agreed Work was sent, the Job is past check-in, or it's a Walk-in"),
  },
});

export const agreedWorkEditRoute = createRoute({
  method: "put",
  path: "/api/admin/jobs/{id}/agreed-work",
  summary:
    "Replace the proposed Agreed Work lines. Once a version has gone to the Customer, this proposes a new version instead.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(AgreedWorkBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("No proposed Agreed Work to edit"),
    422: problemResponse("An Add-on rule is broken, or a Service or Quotation line isn't available"),
  },
});

export const agreedWorkSendRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/agreed-work/send",
  summary:
    "Send the proposed Agreed Work. At or below the booked total it's agreed; above it, the Customer approves in the app unless they confirmed in person. Sending it again does nothing. Agreed work longer than the Bay time extends the Job's claim.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(AgreedWorkSendBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("No proposed Agreed Work to send, or the longer work clashes with the next claim on the Bay"),
    422: problemResponse("No before photo yet"),
  },
});

export const agreedWorkRevertRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/agreed-work/revert",
  summary: "After a decline, agree to the originally booked work as a new version",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse(
      "The Agreed Work wasn't declined, the Job was cancelled, or the longer work clashes with the next claim on the Bay",
    ),
  },
});

export const jobCancelRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/cancel",
  summary: "Cancel a Job whose Agreed Work was declined. The Deposit is refunded in full to its original method.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobCancelBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("The Agreed Work wasn't declined, or the Job is past check-in"),
  },
});

export const jobAssignRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/assign",
  summary:
    "Assign a Detailer once the Agreed Work is agreed; the Job moves to In Progress. Front Desk only at check-in, reassigning needs a Branch Manager or the Owner.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobAssignBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("The Agreed Work isn't agreed, the Job is finished, or another request changed it first"),
    422: problemResponse("Not an active Detailer at this Branch"),
  },
});

export const JobExtendBody = z
  .strictObject({ steps: z.number().int().min(1).max(16).openapi({ description: "Each step is 30 minutes" }) })
  .openapi("JobExtendBody");

export const JobExtension = z
  .strictObject({
    jobId: z.uuid(),
    end: Myt.openapi({ description: "Where the Job's Bay time ends now" }),
    moved: z
      .array(z.strictObject({ bookingId: z.uuid(), bayId: z.uuid(), bayCode: z.string() }))
      .openapi({ description: "Bookings moved to another Bay at the same time" }),
    clash: z
      .strictObject({ bookingId: z.uuid() })
      .nullable()
      .openapi({ description: "The Booking no Bay could take; the Job stops at its start" }),
  })
  .openapi("JobExtension");

export const jobExtendRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/extend",
  summary:
    "Extend an In Progress Job's Bay time. Bookings in the way move to another suitable Bay at the same time; if none is free, the Job stops at that Booking's start and both are flagged as a clash.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobExtendBody) },
  responses: {
    200: ok("The extension", JobExtension),
    ...jobRefusals,
    409: problemResponse(
      "The Job isn't In Progress, or another write kept taking the Bay time (bay-time-clash, with the clash)",
    ),
  },
});

const clubRefusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the club site"),
  404: problemResponse("No such Job, or not this Customer's"),
};

export const clubAgreedWorkRoute = createRoute({
  method: "get",
  path: "/api/club/jobs/{id}/agreed-work",
  summary: "The latest Agreed Work on one of the Customer's Jobs, against the booked total",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: { 200: ok("Agreed Work", ClubAgreedWork), ...clubRefusals },
});

export const agreedWorkDecideRoute = createRoute({
  method: "post",
  path: "/api/club/jobs/{id}/agreed-work/{version}/decide",
  summary: "The Customer agrees to or declines a price increase sent to them",
  security: [{ apiKey: [] }],
  request: { params: VersionParams, body: jsonBody(AgreedWorkDecisionBody) },
  responses: {
    200: ok("Agreed Work", ClubAgreedWork),
    ...clubRefusals,
    409: problemResponse(
      "Already decided, replaced by a newer version, or the longer work clashes with the next claim on the Bay",
    ),
  },
});

// what a Detailer sees of a Job: never the Customer's phone, Points or history
export const DetailerJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    stage: z.enum(DETAILER_STAGES),
    bay: z.strictObject({ id: z.uuid(), code: z.string() }),
    // the Bay time the Job holds
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    customer: z.strictObject({ firstName: z.string() }),
    vehicle: z.strictObject({
      make: z.string().nullable(),
      model: z.string().nullable(),
      colour: z.string().nullable(),
      plate: z.string().nullable(),
    }),
    damageNotes: z.string().nullable(),
    agreedWork: z.strictObject({
      version: z.number().int(),
      status: z.enum(AGREED_WORK_STATUSES),
      lines: z.array(
        z.strictObject({
          name: Translated.nullable(),
          customDescription: z.string().nullable(),
          durationMin: z.number().int(),
        }),
      ),
    }),
    photos: z.array(z.strictObject({ id: z.uuid(), purpose: z.enum(PHOTO_PURPOSES) })),
  })
  .openapi("DetailerJob");

export const MyJobs = z.strictObject({ jobs: z.array(DetailerJob) }).openapi("MyJobs");

// the Job's new step and the Bay time it holds after the move
export const JobAdvanced = z
  .strictObject({ id: z.uuid(), step: z.enum(JOB_STEPS), start: z.iso.datetime(), end: z.iso.datetime() })
  .openapi("JobAdvanced");

export const JobProblemBody = z
  .strictObject({
    note: z.string().trim().min(1).max(1000).optional(),
    // job_problem photos already uploaded to this Job
    photoIds: z.array(z.uuid()).max(6).optional(),
  })
  .refine((b) => b.note !== undefined || !!b.photoIds?.length, { message: "Add a note or a photo", path: ["note"] })
  .openapi("JobProblemBody");

export const JobProblem = z
  .strictObject({ id: z.uuid(), note: z.string(), photoIds: z.array(z.uuid()), at: z.iso.datetime() })
  .openapi("JobProblem");

export const myJobsRoute = createRoute({
  method: "get",
  path: "/api/admin/my-jobs",
  summary: "The Jobs assigned to the signed-in Detailer whose Bay time falls today",
  security: [{ apiKey: [] }],
  responses: {
    200: ok("Today's Jobs", MyJobs),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or a role that's never assigned Jobs"),
  },
});

export const myJobRoute = createRoute({
  method: "get",
  path: "/api/admin/my-jobs/{id}",
  summary: "One Job assigned to the signed-in Detailer, as the one-step view shows it",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job", DetailerJob),
    ...jobRefusals,
    403: problemResponse("Not the admin site, not assigned to the actor, or the actor's own Customer"),
  },
});

export const jobAdvanceRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/advance",
  summary:
    "Move an In Progress Job on one step, into QC. Never past QC: passing it is the QC check. Entering QC frees the rest of the Job's Bay time.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Job's new step", JobAdvanced),
    ...jobRefusals,
    403: problemResponse(
      "Not the admin site, outside the actor's Branch or role, not assigned to the Detailer, the actor's own Customer, or the next step is past QC",
    ),
    409: problemResponse("The Job hasn't started, is collected or cancelled, or another request moved it first"),
  },
});

export const jobProblemRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/problems",
  summary: "Report a Problem on a Job. Front Desk and the Branch Manager of its Branch are told.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobProblemBody) },
  responses: {
    201: ok("The Problem", JobProblem),
    ...jobRefusals,
    409: problemResponse("The Job is collected or cancelled"),
    422: problemResponse("A photo isn't a Problem photo of this Job"),
  },
});

export const jobProblemHandledRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/problems/{problemId}/handled",
  summary: "Mark a reported Problem as handled. Marking it again changes nothing.",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ id: z.uuid(), problemId: z.uuid() }) },
  responses: {
    200: ok("Handled", z.strictObject({ id: z.uuid() })),
    ...jobRefusals,
    404: problemResponse("No such Job, or no such Problem on it"),
    409: problemResponse("The Job is collected or cancelled"),
  },
});

export const JobQcBody = z
  .strictObject({
    result: z.enum(["pass", "send_back"]),
    note: z.string().trim().min(1).max(1000).optional(),
  })
  .refine((b) => b.result === "pass" || b.note !== undefined, {
    message: "Say what needs doing again",
    path: ["note"],
  })
  .openapi("JobQcBody");

export const jobQcRoute = createRoute({
  method: "post",
  path: "/api/admin/jobs/{id}/qc",
  summary:
    "Pass a Job at QC or send it back. A pass needs an after photo, moves the Job to Ready and tells the Customer in their message language. A send back returns it to In Progress with a note.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(JobQcBody) },
  responses: {
    200: ok("The Job", AdminJob),
    ...jobRefusals,
    409: problemResponse("The Job isn't at QC, or another request moved it first"),
    422: problemResponse("No after photo yet"),
  },
});
