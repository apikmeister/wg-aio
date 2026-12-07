import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, SIZE_CLASSES, WALK_IN_STATUSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams, Myt } from "../shared.js";
import { Phone } from "./auth.js";
import { AddOnRules, BookableService } from "./booking.js";

export const WalkInOptionsQuery = z
  .strictObject({ branchId: z.uuid(), sizeClass: z.enum(SIZE_CLASSES) })
  .openapi("WalkInOptionsQuery");

export const WalkInOptions = z
  .strictObject({
    branchId: z.uuid(),
    sizeClass: z.enum(SIZE_CLASSES),
    services: z.array(BookableService).openapi({ description: "What the Branch offers, priced for the Size Class" }),
    addOnRules: AddOnRules,
    termsVersion: z.number().int().nullable().openapi({
      description: "The current Booking Terms version to accept at the counter; null until one is published",
    }),
  })
  .openapi("WalkInOptions");

export const walkInOptionsRoute = createRoute({
  method: "get",
  path: "/api/admin/walk-ins/options",
  summary: "What Front Desk can register a Walk-in for at one Branch, and the Booking Terms version to accept",
  security: [{ apiKey: [] }],
  request: { query: WalkInOptionsQuery },
  responses: {
    200: { description: "Options", content: { "application/json": { schema: WalkInOptions } } },
    ...adminRefusals("No such Branch"),
  },
});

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
    placement: z
      .discriminatedUnion("to", [
        z.strictObject({ to: z.literal("bay"), bayId: z.uuid() }),
        z.strictObject({ to: z.literal("queue") }),
      ])
      .openapi({
        description: "Front Desk puts the car in a Bay free now for the whole work, or in the Walk-in Queue",
      }),
    termsAcceptedVersion: z
      .number()
      .int()
      .positive()
      .openapi({ description: "The current Booking Terms version the Customer accepted at the counter" }),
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

export const walkInRegisterRoute = createRoute({
  method: "post",
  path: "/api/admin/walk-ins",
  summary:
    "Register a Walk-in by phone, creating the Customer if new. Front Desk puts the car in a Bay now, or in the Walk-in Queue with an estimated wait.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(WalkInBody) },
  responses: {
    201: { description: "The Walk-in", content: { "application/json": { schema: WalkIn } } },
    ...adminRefusals("No such Branch"),
    409: problemResponse(
      "The chosen Bay isn't free now for the whole work (no-bay-free), or another request took it first (just-taken)",
    ),
    422: problemResponse(
      "A Service isn't offered or an Add-on rule is broken, the Booking Terms weren't accepted, the chosen Bay doesn't suit the work, or no Bay is free for the whole detailing before closing (no-bay-before-closing)",
    ),
  },
});

export const WalkInAssignBody = z
  .strictObject({
    bayId: z.uuid().optional().openapi({ description: "Left out, the next suitable Bay free now for the whole work" }),
  })
  .openapi("WalkInAssignBody");

export const walkInAssignRoute = createRoute({
  method: "post",
  path: "/api/admin/walk-ins/{id}/assign",
  summary: "Pull a car from the Walk-in Queue into a Bay that suits it and is free now for the whole work",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(WalkInAssignBody) },
  responses: {
    200: { description: "The Walk-in", content: { "application/json": { schema: WalkIn } } },
    ...adminRefusals("No such Walk-in"),
    409: problemResponse("The car isn't waiting any more, or the Bay isn't free now for the whole work (no-bay-free)"),
    422: problemResponse("The chosen Bay doesn't suit the work"),
  },
});
