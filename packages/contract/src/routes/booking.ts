import { createRoute, z } from "@hono/zod-openapi";
import {
  BAY_TYPES,
  BOOKING_STATUSES,
  CHECKOUT_PURPOSES,
  CHECKOUT_STATUSES,
  JOB_STEPS,
  ONLINE_METHODS,
  SERVICE_GROUPS,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { ClubBranch } from "./branches.js";
import { Translated } from "./public.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const signedOut = problemResponse("Not signed in");
const wrongSite = problemResponse("Not the club site");
const notTheirs = problemResponse("No such Branch, or not this Customer's Vehicle");
const vehicleHeld = problemResponse(
  "The Customer's own claim on this Vehicle is still held: confirm it at a branch first",
);

export const BookingOptionsQuery = z
  .strictObject({
    branchId: z
      .uuid()
      .optional()
      .openapi({ description: "Left out, the Member's last-used Branch; a 400 if they have none yet" }),
    vehicleId: z.uuid(),
  })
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
    // where the Service sits in the list
    group: z.enum(SERVICE_GROUPS),
    // for an Add-on, the Services it can go with, any one of them; empty otherwise
    goesWith: z.array(z.uuid()),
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
    // null until the Owner publishes a version
    terms: z.strictObject({ version: z.number().int(), acceptedAt: z.iso.datetime().nullable() }).nullable(),
    // the Branch these options are for, with its contact
    branch: ClubBranch,
    // where the Member last went or is booked to go; null before their first visit
    lastBranchId: z.uuid().nullable(),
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
    hours: z
      .strictObject({ opensAt: z.iso.datetime(), closesAt: z.iso.datetime() })
      .nullable()
      .openapi({ description: "The Branch's opening hours that day, null when it's shut" }),
    starts: z.array(BookingStart),
    totalSen: z.number().int(),
    tierDiscountPct: z.number(),
    estimatedTotalSen: z.number().int(),
    depositSen: z.number().int(),
    holdMinutes: z.number().int(),
    // how long before the start a Member can still change or cancel online, from the Booking Terms in force
    cutoffHours: z.number().int(),
    // a start at or before this is already inside the cut-off, so once booked any change goes through the Branch
    changeViaBranchBefore: z.iso.datetime(),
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
    // needed until this Customer has accepted the current version
    acceptTermsVersion: z.number().int().positive().optional(),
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
    depositSen: z.number().int(),
    // the mock payment page for the Deposit, if one is due
    checkoutId: z.uuid().nullable(),
    termsVersion: z.number().int().nullable(),
  })
  .openapi("Booking");

export const bookingCreateRoute = createRoute({
  method: "post",
  path: "/api/club/bookings",
  summary:
    "Book a start from availability. With a Deposit due the Bay is held as a Tentative Booking for 15 minutes; without one it's confirmed at once.",
  security: [{ apiKey: [] }],
  request: { body: { required: true, content: { "application/json": { schema: BookingCreateBody } } } },
  responses: {
    201: ok("Held, or confirmed", Booking),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: problemResponse("The Vehicle is held, or the time was just taken: nextStarts lists the next free ones"),
    422: problemResponse(
      "An Add-on rule is broken, the Branch doesn't offer a Service, the start isn't offered, or the current Booking Terms weren't accepted",
    ),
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

export const CheckoutParams = z.strictObject({ id: z.uuid() }).openapi("CheckoutParams");

export const Checkout = z
  .strictObject({
    id: z.uuid(),
    purpose: z.enum(CHECKOUT_PURPOSES),
    amountSen: z.number().int(),
    status: z.enum(CHECKOUT_STATUSES),
    expiresAt: z.iso.datetime(),
    // on the Demo Clock, which the browser doesn't know
    secondsLeft: z.number().int(),
    methods: z.array(z.enum(ONLINE_METHODS)),
    // a Booking's Deposit
    booking: z.strictObject({ id: z.uuid(), code: z.string(), status: z.enum(BOOKING_STATUSES) }).nullable(),
    // a Job's balance
    job: z.strictObject({ id: z.uuid(), code: z.string(), step: z.enum(JOB_STEPS) }).nullable(),
    // set when the Deposit is for an accepted Quotation, so the page can lead back to it
    quotationRequestId: z.uuid().nullable(),
  })
  .openapi("Checkout");

// no amount from the client: the server knows what's due
export const CheckoutSimulateBody = z
  .strictObject({ method: z.enum(ONLINE_METHODS), outcome: z.enum(["success", "failure"]) })
  .openapi("CheckoutSimulateBody");

export const CheckoutSimulateResult = z
  .strictObject({ outcome: z.enum(["succeeded", "failed"]), checkout: Checkout })
  .openapi("CheckoutSimulateResult");

const noCheckout = problemResponse("No such checkout, or not this Customer's");

export const checkoutRoute = createRoute({
  method: "get",
  path: "/api/club/checkouts/{id}",
  summary: "The mock payment page: the amount, the hold countdown and the online methods",
  security: [{ apiKey: [] }],
  request: { params: CheckoutParams },
  responses: {
    200: ok("Checkout", Checkout),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: wrongSite,
    404: noCheckout,
  },
});

export const checkoutSimulateRoute = createRoute({
  method: "post",
  path: "/api/club/checkouts/{id}/simulate",
  summary:
    "Simulate the payment. For a Deposit, success confirms the Booking. For a Job's balance, success spends the held Points, uses the Voucher and records the payment. A failure changes nothing: the checkout stays open, with its Bay time or Points held, until it runs out, so another method can be tried. A repeat after a success gives the first result.",
  security: [{ apiKey: [] }],
  request: {
    params: CheckoutParams,
    body: { required: true, content: { "application/json": { schema: CheckoutSimulateBody } } },
  },
  responses: {
    200: ok("The outcome", CheckoutSimulateResult),
    400: problemResponse("Invalid input"),
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: noCheckout,
    409: problemResponse("The hold has run out, or the chosen Voucher can't be used any more"),
  },
});
