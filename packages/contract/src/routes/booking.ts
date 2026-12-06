import { createRoute, z } from "@hono/zod-openapi";
import { BAY_TYPES, BOOKING_STATUSES, SIZE_CLASSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { Translated } from "./public.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const signedOut = problemResponse("Not signed in");
const wrongSite = problemResponse("Not the club site");
const notTheirs = problemResponse("No such Branch, or not this Customer's Vehicle");
const vehicleHeld = problemResponse("The Vehicle has a held Ownership Transfer: confirm it at a branch first");

export const BookingOptionsQuery = z
  .strictObject({ branchId: z.uuid(), vehicleId: z.uuid() })
  .openapi("BookingOptionsQuery");

export const BookableService = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    name: Translated,
    bayType: z.enum(BAY_TYPES),
    isAddOn: z.boolean(),
    priceSen: z.number().int(),
    durationMin: z.number().int(),
  })
  .openapi("BookableService");

export const AddOnRules = z
  .strictObject({
    // the Service needs at least one of anyOf in the same Booking
    requires: z.array(z.strictObject({ serviceId: z.uuid(), anyOf: z.array(z.uuid()) })),
    // at most one Service from each group per Booking
    atMostOne: z.array(z.array(z.uuid())),
  })
  .openapi("AddOnRules");

export const BookingOptions = z
  .strictObject({
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    sizeClass: z.enum(SIZE_CLASSES),
    services: z.array(BookableService),
    addOnRules: AddOnRules,
    tierDiscountPct: z.number(),
  })
  .openapi("BookingOptions");

const ServiceIds = z
  .array(z.uuid())
  .min(1)
  .max(10)
  .refine((ids) => new Set(ids).size === ids.length, { message: "A Service is listed twice" });

export const BookingAvailabilityQuery = z
  .strictObject({
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    // repeat the parameter for each Service
    serviceIds: z.preprocess((v) => (typeof v === "string" ? [v] : v), ServiceIds),
    date: z.iso.date(),
  })
  .openapi("BookingAvailabilityQuery");

export const BookingStart = z
  .strictObject({ start: z.iso.datetime(), readyAt: z.iso.datetime() })
  .openapi("BookingStart", { description: "Drop off at start, ready around readyAt" });

export const BookingAvailability = z
  .strictObject({
    date: z.iso.date(),
    durationMin: z.number().int(),
    bayType: z.enum(BAY_TYPES),
    starts: z.array(BookingStart),
    totalSen: z.number().int(),
    tierDiscountPct: z.number(),
    estimatedTotalSen: z.number().int(),
    holdMinutes: z.number().int(),
  })
  .openapi("BookingAvailability");

const breaksRules = problemResponse("An Add-on rule is broken, or the Branch doesn't offer a Service");

export const bookingAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/club/booking/availability",
  summary: "Every start on one day where a suitable Bay is free for the whole duration",
  security: [{ apiKey: [] }],
  request: { query: BookingAvailabilityQuery },
  responses: {
    200: ok("Starts", BookingAvailability),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: wrongSite,
    404: notTheirs,
    409: vehicleHeld,
    422: breaksRules,
  },
});

// no prices from the client: the server prices every line
export const BookingCreateBody = z
  .strictObject({
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    serviceIds: ServiceIds,
    start: z.iso.datetime({ offset: true }),
  })
  .openapi("BookingCreateBody");

export const BookingLine = z
  .strictObject({ serviceId: z.uuid(), priceSen: z.number().int(), durationMin: z.number().int() })
  .openapi("BookingLine");

export const Booking = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    status: z.enum(BOOKING_STATUSES),
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    bay: z.strictObject({ id: z.uuid(), code: z.string(), type: z.enum(BAY_TYPES) }),
    start: z.iso.datetime(),
    readyAt: z.iso.datetime(),
    holdExpiresAt: z.iso.datetime().nullable(),
    lines: z.array(BookingLine),
    totalSen: z.number().int(),
    tierDiscountPct: z.number(),
    estimatedTotalSen: z.number().int(),
  })
  .openapi("Booking");

export const bookingCreateRoute = createRoute({
  method: "post",
  path: "/api/club/bookings",
  summary: "Book a start from availability. The Bay is held as a Tentative Booking for 15 minutes.",
  security: [{ apiKey: [] }],
  request: { body: { required: true, content: { "application/json": { schema: BookingCreateBody } } } },
  responses: {
    201: ok("Held", Booking),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: problemResponse("The Vehicle is held, or the time was just taken: nextStarts lists the next free ones"),
    422: problemResponse("An Add-on rule is broken, the Branch doesn't offer a Service, or the start isn't offered"),
  },
});

export const bookingOptionsRoute = createRoute({
  method: "get",
  path: "/api/club/booking/options",
  summary: "What this Customer can book for one Vehicle at one Branch, priced for its Size Class",
  security: [{ apiKey: [] }],
  request: { query: BookingOptionsQuery },
  responses: {
    200: ok("Options", BookingOptions),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: wrongSite,
    404: notTheirs,
    409: vehicleHeld,
  },
});
