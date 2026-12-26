import { createRoute, z } from "@hono/zod-openapi";
import { AGREED_WORK_APPROVALS, JOB_EVENT_KINDS, JOB_STEPS, PHOTO_PURPOSES, SIZE_CLASSES } from "../enums.js";
import { adminRefusals, IdParams } from "../shared.js";
import { BranchRef } from "./club.js";
import { JobPhoto } from "./job-reads.js";
import { AgreedWork } from "./jobs.js";
import { JobPayment } from "./payments.js";
import { RefundRaiseState } from "./refunds.js";

const Person = z.strictObject({ id: z.uuid(), name: z.string() });

export const StaffJobEvent = z
  .strictObject({
    kind: z.enum(JOB_EVENT_KINDS),
    at: z.iso.datetime(),
    // null when the platform did it on its own
    by: Person.nullable(),
    step: z.enum(JOB_STEPS).nullable(),
    note: z.string().nullable(),
    detailer: Person.nullable(),
    agreedWork: z
      .strictObject({
        action: z.string(),
        version: z.number().int(),
        // how an agreed version was agreed; null for the other actions
        approval: z.enum(AGREED_WORK_APPROVALS).nullable(),
      })
      .nullable(),
    extendedTo: z.iso.datetime().nullable(),
    photo: z.enum(PHOTO_PURPOSES).nullable(),
  })
  .openapi("StaffJobEvent");

export const StaffJobProblem = z
  .strictObject({
    id: z.uuid(),
    note: z.string(),
    at: z.iso.datetime(),
    by: Person.nullable(),
  })
  .openapi("StaffJobProblem");

export const StaffJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    branch: BranchRef,
    bay: z.strictObject({ id: z.uuid(), code: z.string() }),
    // the Bay time the Job holds
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    bookingCode: z.string().nullable(),
    // never a phone
    customer: Person,
    vehicle: z.strictObject({
      id: z.uuid(),
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
    }),
    sizeClass: z.enum(SIZE_CLASSES),
    mileageKm: z.number().int(),
    damageNotes: z.string().nullable(),
    detailer: Person.nullable(),
    // each step reached so far, oldest first
    steps: z.array(z.strictObject({ step: z.enum(JOB_STEPS), at: z.iso.datetime() })),
    extensions: z.array(
      z.strictObject({ steps: z.number().int(), to: z.iso.datetime(), at: z.iso.datetime(), by: Person.nullable() }),
    ),
    photos: z.array(JobPhoto),
    // newest version first
    agreedWork: z.array(AgreedWork),
    // the Deposit, balance payments and refunds, voided ones included
    payments: z.array(JobPayment),
    // still to pay once Ready, so Collect can wait for 0; null before then
    amountDueSen: z.number().int().nullable(),
    // paid above the bill and not refunded yet, e.g. a Deposit on work that was cut down
    overpaidSen: z.number().int(),
    timeline: z.array(StaffJobEvent),
    // reported and not marked as handled yet, oldest first
    openProblems: z.array(StaffJobProblem),
    // the Branch's active Detailers, when the actor may assign one
    detailers: z.array(Person),
    // a Branch Manager of this Branch or the Owner, with a PIN set
    approvers: z.array(Person),
    // what the actor may do here; the server checks each again
    can: z.strictObject({
      qc: z.boolean(),
      assign: z.boolean(),
      extend: z.boolean(),
      handleProblem: z.boolean(),
      checkout: z.boolean(),
      voidPayment: z.boolean(),
      collect: z.boolean(),
    }),
    refund: RefundRaiseState.nullable().openapi({
      description: "Refunding a collected Job; null before it's collected or when the actor can't raise one",
    }),
  })
  .openapi("StaffJob");

export const staffJobRoute = createRoute({
  method: "get",
  path: "/api/admin/jobs/{id}",
  summary:
    "One Job as Front Desk, the Branch Manager and the Owner see it: steps, Detailer, extensions, photos, every Agreed Work version, payments and who did what when",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "The Job", content: { "application/json": { schema: StaffJob } } },
    ...adminRefusals("No such Job"),
  },
});
