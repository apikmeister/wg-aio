import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, SIZE_CLASSES, WALK_IN_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { Phone } from "./auth.js";

const Myt = z.iso.datetime({ offset: true }).openapi({ description: "MYT, written with its +08:00 offset" });

export const WalkInBody = z
  .strictObject({
    branchId: z.uuid(),
    phone: Phone,
    // name and language are only set on a new Customer
    name: z.string().trim().min(1).max(100).optional(),
    messageLanguage: z.enum(LANGUAGES),
    vehicle: z.strictObject({
      plate: z.string().trim().min(2).max(20),
      make: z.string().trim().min(1).max(40).optional(),
      model: z.string().trim().min(1).max(60).optional(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
    serviceIds: z
      .array(z.uuid())
      .min(1)
      .max(10)
      .refine((ids) => new Set(ids).size === ids.length, { message: "A Service is listed twice" }),
    mileageKm: z.number().int().min(0).max(2_000_000),
  })
  .openapi("WalkInBody");

export const WalkIn = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(WALK_IN_STATUSES),
    position: z.number().int(),
    estimatedStart: Myt.nullable().openapi({ description: "When a suitable Bay looks free, while the car waits" }),
    customer: z.strictObject({ id: z.uuid(), name: z.string(), created: z.boolean() }),
    vehicleId: z.uuid(),
    job: z
      .strictObject({ id: z.uuid(), code: z.string(), bayId: z.uuid(), bayCode: z.string(), start: Myt, end: Myt })
      .nullable()
      .openapi({ description: "Set once the car has a Bay" }),
  })
  .openapi("WalkIn");

const refusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, outside the actor's Branch or role, or the actor's own Customer"),
};

export const walkInRegisterRoute = createRoute({
  method: "post",
  path: "/api/admin/walk-ins",
  summary:
    "Register a Walk-in by phone, creating the Customer if new. The car gets a Bay now, or joins the Walk-in Queue with an estimated wait.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(WalkInBody) },
  responses: {
    201: { description: "The Walk-in", content: { "application/json": { schema: WalkIn } } },
    ...refusals,
    404: problemResponse("No such Branch"),
    409: problemResponse("Another request took the Bay time first (just-taken)"),
    422: problemResponse(
      "A Service isn't offered or an Add-on rule is broken, or no Bay is free for the whole detailing before closing (offer-booking)",
    ),
  },
});

const IdParams = z.strictObject({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });

export const walkInAssignRoute = createRoute({
  method: "post",
  path: "/api/admin/walk-ins/{id}/assign",
  summary: "Pull a car from the Walk-in Queue into a suitable Bay that is free now for the whole work",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "The Walk-in", content: { "application/json": { schema: WalkIn } } },
    ...refusals,
    404: problemResponse("No such Walk-in"),
    409: problemResponse("The car isn't waiting any more, or no suitable Bay is free for the whole work"),
  },
});
