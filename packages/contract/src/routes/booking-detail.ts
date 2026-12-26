import { createRoute, z } from "@hono/zod-openapi";
import {
  BAY_TYPES,
  BOOKING_KINDS,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  DEPOSIT_OUTCOMES,
  JOB_STEPS,
  LANGUAGES,
  PAYMENT_CHANNELS,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals, IdParams } from "../shared.js";
import { Phone } from "./auth.js";
import { Booking, BookingAvailability, BookingAvailabilityQuery, BookingOptions, BookingStart } from "./booking.js";
import { BranchRef, LocalText, Plate } from "./club.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

const signedOut = problemResponse("Not signed in");
const invalid = problemResponse("Invalid input");
const notTheirs = problemResponse("No such Booking, or not this Customer's");
const notOpen = problemResponse("The Booking isn't waiting for its visit any more");

export const BookingDetailLine = z
  .strictObject({
    serviceId: z.uuid().nullable(),
    name: LocalText,
    priceSen: z.number().int(),
    durationMin: z.number().int(),
  })
  .openapi("BookingDetailLine");

export const BookingDetail = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    kind: z.enum(BOOKING_KINDS),
    status: z.enum(BOOKING_STATUSES),
    source: z.enum(BOOKING_SOURCES),
    // with its contact, for Call and WhatsApp
    branch: BranchRef.extend({ phone: z.string(), whatsapp: z.string() }),
    vehicle: z.strictObject({
      id: z.uuid(),
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
    start: z.iso.datetime(),
    readyAt: z.iso.datetime(),
    holdExpiresAt: z.iso.datetime().nullable(),
    lines: z.array(BookingDetailLine),
    deposit: z.strictObject({
      requiredSen: z.number().int(),
      paidSen: z.number().int(),
      outcome: z.enum(DEPOSIT_OUTCOMES).nullable(),
      // the mock payment page while the Deposit is still due
      checkoutId: z.uuid().nullable(),
    }),
    // null on a staff-made Booking until the Customer accepts the Terms at check-in
    termsVersion: z.number().int().nullable(),
    cutoff: z.strictObject({ at: z.iso.datetime(), hours: z.number().int(), passed: z.boolean() }),
    canReschedule: z.boolean(),
    canCancel: z.boolean(),
    // what it should come to with the Customer's Tier discount today; the final price is agreed at check-in
    estimate: z.strictObject({
      totalSen: z.number().int(),
      tierDiscountPct: z.number(),
      estimatedTotalSen: z.number().int(),
    }),
    // the Job its check-in started, and how far that has got
    jobId: z.uuid().nullable(),
    jobStep: z.enum(JOB_STEPS).nullable(),
  })
  .openapi("BookingDetail");

export const AdminBookingDetail = BookingDetail.extend({
  bay: z.strictObject({ id: z.uuid(), code: z.string(), type: z.enum(BAY_TYPES) }),
  // in full: Front Desk calls the Customer about their own Branch's Bookings
  customer: z.strictObject({ id: z.uuid(), name: z.string(), phone: z.string() }),
  payments: z.array(
    z.strictObject({
      id: z.uuid(),
      kind: z.enum(PAYMENT_KINDS),
      channel: z.enum(PAYMENT_CHANNELS),
      method: z.enum(PAYMENT_METHODS),
      amountSen: z.number().int(),
      paidAt: z.iso.datetime(),
    }),
  ),
  canCheckIn: z.boolean().openapi({
    description: "Confirmed, due today on the Demo Clock, and the viewer may check in at its Branch",
  }),
}).openapi("AdminBookingDetail");

export const BookingRescheduleBody = z
  .strictObject({ start: z.iso.datetime({ offset: true }).openapi({ description: "A start from availability" }) })
  .openapi("BookingRescheduleBody");

export const RescheduleAvailabilityQuery = z
  .strictObject({ date: z.iso.date() })
  .openapi("RescheduleAvailabilityQuery");

export const RescheduleAvailability = z
  .strictObject({
    date: z.iso.date(),
    durationMin: z.number().int(),
    bayType: z.enum(BAY_TYPES),
    hours: z.strictObject({ opensAt: z.iso.datetime(), closesAt: z.iso.datetime() }).nullable(),
    starts: z.array(BookingStart),
  })
  .openapi("RescheduleAvailability");

export const clubBookingRoute = createRoute({
  method: "get",
  path: "/api/club/bookings/{id}",
  summary: "One of the signed-in Customer's Bookings, with the cut-off and what a cancel would do with the Deposit",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("Booking", BookingDetail),
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: notTheirs,
  },
});

export const CancelPreview = z
  .strictObject({
    cutoffAt: z.iso.datetime(),
    insideCutoff: z.boolean(),
    // a Customer can't cancel inside the cut-off; staff can
    canCancel: z.boolean(),
    depositPaidSen: z.number().int(),
    // what a cancel now does with the Deposit; null with nothing paid
    depositOutcome: z.enum(["kept", "refunded"]).nullable(),
    refundSen: z.number().int(),
  })
  .openapi("CancelPreview");

export const clubCancelPreviewRoute = createRoute({
  method: "get",
  path: "/api/club/bookings/{id}/cancel-preview",
  summary: "What cancelling now would do with the Deposit, shown before the Customer confirms",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("Cancel preview", CancelPreview),
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: notTheirs,
  },
});

export const clubRescheduleAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/club/bookings/{id}/availability",
  summary: "The starts on one day the Booking can move to, for the same work",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: RescheduleAvailabilityQuery },
  responses: {
    200: ok("Starts", RescheduleAvailability),
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: notTheirs,
  },
});

export const clubBookingRescheduleRoute = createRoute({
  method: "post",
  path: "/api/club/bookings/{id}/reschedule",
  summary:
    "Move the Booking to another start, up to the cut-off. The new Bay time is claimed and the old one freed together; the Deposit and Booking Terms carry over.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(BookingRescheduleBody) },
  responses: {
    200: ok("The Booking, moved", BookingDetail),
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: problemResponse("Past the cut-off, not confirmed, or the time was just taken (with nextStarts)"),
    422: problemResponse("The start isn't offered"),
  },
});

export const clubBookingCancelRoute = createRoute({
  method: "post",
  path: "/api/club/bookings/{id}/cancel",
  summary:
    "Cancel the Booking, up to the cut-off. The Booking Terms it was made under decide whether the Deposit is refunded.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Booking, cancelled", BookingDetail),
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: problemResponse("Past the cut-off, or the Booking isn't waiting for its visit any more"),
  },
});

const DEPOSIT_COUNTER_METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const;

export const StaffDepositChoice = z
  .discriminatedUnion("via", [
    z.strictObject({ via: z.literal("link") }),
    z.strictObject({ via: z.literal("counter"), method: z.enum(DEPOSIT_COUNTER_METHODS) }),
  ])
  .openapi("StaffDepositChoice");

export const StaffNewCustomer = z
  .strictObject({
    phone: Phone,
    name: z.string().trim().min(1).max(100),
    messageLanguage: z.enum(LANGUAGES),
    vehicle: z.strictObject({
      plate: Plate,
      make: z.string().trim().min(1).max(40),
      model: z.string().trim().min(1).max(60),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
  })
  .openapi("StaffNewCustomer");

const oneOf =
  (a: string, b: string) =>
  (value: Record<string, unknown>): boolean =>
    (value[a] === undefined) !== (value[b] === undefined);

// no prices from the client: the server prices every line
export const StaffBookingBody = z
  .strictObject({
    branchId: z.uuid(),
    vehicleId: z.uuid().optional().openapi({ description: "A Vehicle in the Customer's Garage" }),
    newCustomer: StaffNewCustomer.optional().openapi({
      description: "Or a Customer who isn't known yet, created with their Vehicle and the Booking together",
    }),
    serviceIds: z
      .array(z.uuid())
      .min(1)
      .max(10)
      .refine((ids) => new Set(ids).size === ids.length, { message: "A Service is listed twice" }),
    start: z.iso.datetime({ offset: true }),
    deposit: StaffDepositChoice.optional().openapi({
      description:
        "When a Deposit is due: a link for the Customer to pay online while the time is held, or taken at the counter now. Left out, it's a link.",
    }),
  })
  .refine(oneOf("vehicleId", "newCustomer"), { message: "Give a vehicleId or a newCustomer", path: ["vehicleId"] })
  .openapi("StaffBookingBody");

export const StaffBooking = Booking.extend({
  source: z.literal("staff"),
  customerId: z.uuid(),
}).openapi("StaffBooking");

// a Vehicle in a Garage, or the Size Class of a new Customer's
const bookedFor = {
  vehicleId: z.uuid().optional(),
  sizeClass: z.enum(SIZE_CLASSES).optional(),
};
const oneVehicle = { message: "Give a vehicleId or a sizeClass", path: ["vehicleId"] };

export const StaffBookingOptionsQuery = z
  .strictObject({ branchId: z.uuid(), ...bookedFor })
  .refine(oneOf("vehicleId", "sizeClass"), oneVehicle)
  .openapi("StaffBookingOptionsQuery");

export const StaffBookingOptions = BookingOptions.omit({ branch: true, lastBranchId: true })
  .extend({ vehicleId: z.uuid().nullable() })
  .openapi("StaffBookingOptions");

export const StaffBookingAvailabilityQuery = BookingAvailabilityQuery.extend(bookedFor)
  .refine(oneOf("vehicleId", "sizeClass"), oneVehicle)
  .openapi("StaffBookingAvailabilityQuery");

export const StaffBookingCustomerBody = z
  .strictObject({ branchId: z.uuid(), phone: Phone })
  .openapi("StaffBookingCustomerBody");

export const StaffBookingCustomer = z
  .strictObject({
    customer: z.strictObject({ id: z.uuid(), name: z.string(), phone: z.string() }),
    vehicles: z
      .array(
        z.strictObject({
          id: z.uuid(),
          plate: z.string().nullable(),
          make: z.string().nullable(),
          model: z.string().nullable(),
          sizeClass: z.enum(SIZE_CLASSES),
        }),
      )
      .openapi({ description: "The Vehicles the Customer owns now" }),
  })
  .openapi("StaffBookingCustomer");

export const adminBookingCustomerRoute = createRoute({
  method: "post",
  path: "/api/admin/booking/customer-lookup",
  summary:
    "Find the Customer to book for by their phone, with the Vehicles they own. The phone goes in the body, and each find is audited.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(StaffBookingCustomerBody) },
  responses: {
    200: ok("The Customer", StaffBookingCustomer),
    ...adminRefusals("No such Branch, or no Customer with that phone"),
  },
});

export const adminBookingOptionsRoute = createRoute({
  method: "get",
  path: "/api/admin/booking/options",
  summary:
    "What staff can book at their Branch for a Customer's Vehicle, or for a new Customer's Vehicle of a Size Class",
  security: [{ apiKey: [] }],
  request: { query: StaffBookingOptionsQuery },
  responses: {
    200: ok("Options", StaffBookingOptions),
    ...adminRefusals("No such Branch or Vehicle"),
  },
});

export const adminBookingAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/admin/booking/availability",
  summary: "Every start on one day where a suitable Bay is free for the whole work, as for an online Booking",
  security: [{ apiKey: [] }],
  request: { query: StaffBookingAvailabilityQuery },
  responses: {
    200: ok("Starts", BookingAvailability),
    ...adminRefusals("No such Branch or Vehicle"),
    422: problemResponse("An Add-on rule is broken, or the Branch doesn't offer a Service"),
  },
});

export const staffBookingCreateRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings",
  summary:
    "Book for a Customer at the actor's Branch, or for a new Customer created with their Vehicle in the same step. A Deposit due is paid through a link while the time is held, or taken at the counter. The Booking Terms are accepted at check-in.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(StaffBookingBody) },
  responses: {
    201: ok("Held, or confirmed", StaffBooking),
    ...adminRefusals("No such Branch or Vehicle"),
    409: problemResponse(
      "The phone is already a Customer's, the plate is in someone else's Garage, or the time was just taken: nextStarts lists the next free ones",
    ),
    422: problemResponse(
      "An Add-on rule is broken, the Branch doesn't offer a Service, the start isn't offered, or the Vehicle can't be added",
    ),
  },
});

export const adminBookingRoute = createRoute({
  method: "get",
  path: "/api/admin/bookings/{id}",
  summary: "One of the Branch's Bookings, with its payments, the cut-off and what a cancel would do with the Deposit",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("Booking", AdminBookingDetail),
    ...adminRefusals("No such Booking"),
  },
});

export const adminCancelPreviewRoute = createRoute({
  method: "get",
  path: "/api/admin/bookings/{id}/cancel-preview",
  summary: "What cancelling now would do with the Deposit, as the Booking's Terms say",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("Cancel preview", CancelPreview),
    ...adminRefusals("No such Booking"),
  },
});

export const adminRescheduleAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/admin/bookings/{id}/availability",
  summary: "The starts on one day the Booking can move to, for the same work",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: RescheduleAvailabilityQuery },
  responses: {
    200: ok("Starts", RescheduleAvailability),
    ...adminRefusals("No such Booking"),
  },
});

export const adminBookingRescheduleRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings/{id}/reschedule",
  summary:
    "Move the Booking to another start, at any time. The new Bay time is claimed and the old one freed together; the Deposit and Booking Terms carry over.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(BookingRescheduleBody) },
  responses: {
    200: ok("The Booking, moved", AdminBookingDetail),
    ...adminRefusals("No such Booking"),
    409: problemResponse("Not confirmed, or the time was just taken (with nextStarts)"),
    422: problemResponse("The start isn't offered"),
  },
});

export const adminBookingDepositRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings/{id}/deposit",
  summary:
    "For a Booking held for its Deposit: send the Customer the payment link again, or take the Deposit at the counter, which confirms the Booking",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(StaffDepositChoice) },
  responses: {
    200: ok("The Booking", AdminBookingDetail),
    ...adminRefusals("No such Booking"),
    409: problemResponse("The Booking isn't held for its Deposit any more"),
  },
});

export const adminBookingCancelRoute = createRoute({
  method: "post",
  path: "/api/admin/bookings/{id}/cancel",
  summary:
    "Cancel the Booking. Inside the cut-off the Deposit is kept, outside it refunded, as the Booking Terms it was made under say.",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("The Booking, cancelled", AdminBookingDetail),
    ...adminRefusals("No such Booking"),
    409: notOpen,
  },
});
