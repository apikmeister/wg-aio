import { createRoute, z } from "@hono/zod-openapi";
import {
  BAY_TYPES,
  BOOKING_KINDS,
  BOOKING_STATUSES,
  QUOTATION_REQUEST_STATUSES,
  QUOTATION_STATUSES,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { IdParams } from "../shared.js";
import { BookingStart } from "./booking.js";
import { LocalText } from "./club.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

const signedOut = problemResponse("Not signed in");
const invalid = problemResponse("Invalid input");

export const QuotationSummary = z
  .strictObject({
    id: z.uuid(),
    revision: z.number().int(),
    status: z.enum(QUOTATION_STATUSES),
    totalSen: z.number().int(),
    expiresAt: z.iso.datetime(),
  })
  .openapi("QuotationSummary");

export const QuotationRequestCreateBody = z
  .strictObject({
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    serviceId: z.uuid().optional().openapi({
      description: "The PPF or window film Service it's for, priced by Quotation and offered at the Branch",
    }),
    coverage: z.string().trim().min(1).max(500),
  })
  .openapi("QuotationRequestCreateBody");

export const RequestedService = z.strictObject({ id: z.uuid(), code: z.string(), name: LocalText });

const requestedService = RequestedService.nullable().openapi({
  description: "The Service it's for; null on requests made before one was picked",
});

export const ClubQuotationRequest = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(QUOTATION_REQUEST_STATUSES),
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    coverage: z.string(),
    service: requestedService,
    createdAt: z.iso.datetime(),
    quotation: QuotationSummary.nullable(),
  })
  .openapi("ClubQuotationRequest");

export const ClubQuotationRequestList = z
  .strictObject({ requests: z.array(ClubQuotationRequest) })
  .openapi("ClubQuotationRequestList");

export const QuotationLine = z
  .strictObject({ id: z.uuid(), description: LocalText, serviceId: z.uuid().nullable(), priceSen: z.number().int() })
  .openapi("QuotationLine");

export const Quotation = z
  .strictObject({
    id: z.uuid(),
    requestId: z.uuid(),
    branchId: z.uuid(),
    revision: z.number().int(),
    replacesQuotationId: z.uuid().nullable(),
    // expired as soon as the Demo Clock passes expiresAt, before run-due marks it
    status: z.enum(QUOTATION_STATUSES),
    lines: z.array(QuotationLine),
    totalSen: z.number().int(),
    depositSen: z.number().int(),
    daysNeeded: z.number().int(),
    expiresAt: z.iso.datetime(),
    issuedBy: z.strictObject({ displayName: z.string() }),
    // the Booking it became once accepted; null until then
    bookingId: z.uuid().nullable(),
  })
  .openapi("Quotation");

const LineText = z.string().trim().min(1).max(200);

// staff price each line; the server adds them up
export const QuotationLineInput = z
  .strictObject({
    // typed in, or carried over with its translations when revising
    description: z.union([
      LineText,
      z.strictObject({ en: LineText, ms: LineText.optional(), "zh-CN": LineText.optional() }),
    ]),
    serviceId: z.uuid().optional(),
    priceSen: z.number().int().min(0).max(100_000_000),
  })
  .openapi("QuotationLineInput");

const QuotationTerms = {
  lines: z.array(QuotationLineInput).min(1).max(20),
  daysNeeded: z.number().int().min(1).max(30),
};

export const QuotationIssueBody = z
  .strictObject({ requestId: z.uuid(), ...QuotationTerms })
  .openapi("QuotationIssueBody");

export const QuotationReviseBody = z.strictObject(QuotationTerms).openapi("QuotationReviseBody");

export const InspectionVisitBody = z
  .strictObject({ start: z.iso.datetime({ offset: true }) })
  .openapi("InspectionVisitBody");

const BookedBay = z.strictObject({ id: z.uuid(), code: z.string(), type: z.enum(BAY_TYPES) });

export const InspectionVisit = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    kind: z.enum(BOOKING_KINDS),
    status: z.enum(BOOKING_STATUSES),
    branchId: z.uuid(),
    bay: BookedBay,
    start: z.iso.datetime(),
    readyAt: z.iso.datetime(),
  })
  .openapi("InspectionVisit");

export const InspectionVisitAvailabilityQuery = z
  .strictObject({ date: z.iso.date() })
  .openapi("InspectionVisitAvailabilityQuery");

export const InspectionVisitAvailability = z
  .strictObject({
    date: z.iso.date(),
    durationMin: z.number().int(),
    hours: z
      .strictObject({ opensAt: z.iso.datetime(), closesAt: z.iso.datetime() })
      .nullable()
      .openapi({ description: "The Branch's opening hours that day, null when it's shut" }),
    starts: z.array(BookingStart),
  })
  .openapi("InspectionVisitAvailability");

export const AdminQuotationRequest = z
  .strictObject({
    id: z.uuid(),
    status: z.enum(QUOTATION_REQUEST_STATUSES),
    branchId: z.uuid(),
    coverage: z.string(),
    service: requestedService,
    createdAt: z.iso.datetime(),
    // in full, for Call and WhatsApp
    customer: z.strictObject({ id: z.uuid(), name: z.string().nullable(), phone: z.string() }),
    vehicle: z.strictObject({
      id: z.uuid(),
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
      sizeClass: z.enum(SIZE_CLASSES),
    }),
    photoIds: z.array(z.uuid()),
    quotation: QuotationSummary.nullable(),
    booking: z
      .strictObject({ id: z.uuid(), code: z.string() })
      .nullable()
      .openapi({ description: "The Booking an accepted Quotation became" }),
  })
  .openapi("AdminQuotationRequest");

export const AdminQuotationRequestList = z
  .strictObject({ requests: z.array(AdminQuotationRequest) })
  .openapi("AdminQuotationRequestList");

export const AdminQuotationRequestQuery = z.strictObject({ branchId: z.uuid() }).openapi("AdminQuotationRequestQuery");

export const QuotationAvailabilityQuery = z.strictObject({ date: z.iso.date() }).openapi("QuotationAvailabilityQuery");

export const QuotationAvailability = z
  .strictObject({
    date: z.iso.date(),
    daysNeeded: z.number().int(),
    starts: z.array(BookingStart),
    totalSen: z.number().int(),
    depositSen: z.number().int(),
    holdMinutes: z.number().int(),
  })
  .openapi("QuotationAvailability");

export const QuotationAcceptBody = z
  .strictObject({
    start: z.iso.datetime({ offset: true }),
    // needed until this Customer has accepted the current version
    acceptTermsVersion: z.number().int().positive().optional(),
  })
  .openapi("QuotationAcceptBody");

export const QuotationBooking = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    kind: z.enum(BOOKING_KINDS),
    status: z.enum(BOOKING_STATUSES),
    branchId: z.uuid(),
    vehicleId: z.uuid(),
    bay: BookedBay,
    start: z.iso.datetime(),
    readyAt: z.iso.datetime(),
    // null only when a zero total leaves no Deposit to pay
    holdExpiresAt: z.iso.datetime().nullable(),
    totalSen: z.number().int(),
    depositSen: z.number().int(),
    // the mock payment page for the Deposit
    checkoutId: z.uuid().nullable(),
    termsVersion: z.number().int().nullable(),
  })
  .openapi("QuotationBooking");

const notTheirs = problemResponse("No such Quotation, or not this Customer's");
const notOpen = problemResponse("The Quotation has expired, or is no longer open");
const outsideScope = problemResponse("Not the admin site, a role without Quotations, or the actor's own Customer");
const otherBranch = problemResponse("Not the admin site, or outside the actor's Branch, role or own Customer");

export const clubQuotationRequestCreateRoute = createRoute({
  method: "post",
  path: "/api/club/quotation-requests",
  summary: "Ask for a PPF or window film Quotation for one of the Customer's Vehicles; photos follow as uploads",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(QuotationRequestCreateBody) },
  responses: {
    201: { description: "Requested", ...json(ClubQuotationRequest) },
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: problemResponse("No such Branch, or not this Customer's Vehicle"),
    409: problemResponse("The Customer's own claim on this Vehicle is still held"),
    422: problemResponse(
      "The Branch does no PPF or window film, or the Service isn't priced by Quotation or offered there",
    ),
  },
});

export const clubQuotationRequestsRoute = createRoute({
  method: "get",
  path: "/api/club/quotation-requests",
  summary: "The Customer's Quotation Requests, newest first, each with its latest Quotation",
  security: [{ apiKey: [] }],
  responses: {
    200: { description: "Requests", ...json(ClubQuotationRequestList) },
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: problemResponse("No Customer behind this session"),
  },
});

export const clubQuotationRoute = createRoute({
  method: "get",
  path: "/api/club/quotations/{id}",
  summary: "One of the Customer's Quotations, with its lines, total and Deposit",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "Quotation", ...json(Quotation) },
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: notTheirs,
  },
});

export const clubQuotationAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/club/quotations/{id}/availability",
  summary: "Starts on one day where a Film Bay is free for all the days the Quotation needs",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: QuotationAvailabilityQuery },
  responses: {
    200: { description: "Starts", ...json(QuotationAvailability) },
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site"),
    404: notTheirs,
    409: notOpen,
  },
});

export const clubQuotationAcceptRoute = createRoute({
  method: "post",
  path: "/api/club/quotations/{id}/accept",
  summary:
    "Accept at a start from availability: a Tentative Booking held for 15 minutes while the 30% Deposit is paid on the mock payment page",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(QuotationAcceptBody) },
  responses: {
    201: { description: "Held", ...json(QuotationBooking) },
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: problemResponse(
      "The Quotation has expired or is no longer open, the Vehicle is held, or the time was just taken: nextStarts lists the next free ones",
    ),
    422: problemResponse("The start isn't offered, or the current Booking Terms weren't accepted"),
  },
});

export const clubQuotationDeclineRoute = createRoute({
  method: "post",
  path: "/api/club/quotations/{id}/decline",
  summary: "Decline a Quotation",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "Declined", ...json(Quotation) },
    400: invalid,
    401: signedOut,
    403: problemResponse("Not the club site, or no Origin"),
    404: notTheirs,
    409: notOpen,
  },
});

export const adminQuotationRequestsRoute = createRoute({
  method: "get",
  path: "/api/admin/quotation-requests",
  summary: "A Branch's Quotation Requests, newest first, with photos and each one's latest Quotation",
  security: [{ apiKey: [] }],
  request: { query: AdminQuotationRequestQuery },
  responses: {
    200: { description: "Requests", ...json(AdminQuotationRequestList) },
    400: invalid,
    401: signedOut,
    403: otherBranch,
  },
});

export const adminQuotationRoute = createRoute({
  method: "get",
  path: "/api/admin/quotations/{id}",
  summary: "One Quotation with its lines, to revise from",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: { description: "Quotation", ...json(Quotation) },
    400: invalid,
    401: signedOut,
    403: outsideScope,
    404: problemResponse("No such Quotation, or another Branch's"),
  },
});

export const adminQuotationIssueRoute = createRoute({
  method: "post",
  path: "/api/admin/quotations",
  summary: "Send a Quotation for a Quotation Request. It expires 14 days later on the Demo Clock.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(QuotationIssueBody) },
  responses: {
    201: { description: "Issued", ...json(Quotation) },
    400: invalid,
    401: signedOut,
    403: outsideScope,
    404: problemResponse("No such Quotation Request, or another Branch's"),
    409: problemResponse("The request already has a Quotation: revise that one"),
    422: problemResponse("A line names a Service that isn't priced by Quotation"),
  },
});

export const adminQuotationReviseRoute = createRoute({
  method: "post",
  path: "/api/admin/quotations/{id}/revise",
  summary: "Replace an open or expired Quotation with a revised one, with a fresh 14-day expiry",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(QuotationReviseBody) },
  responses: {
    201: { description: "The revised Quotation", ...json(Quotation) },
    400: invalid,
    401: signedOut,
    403: outsideScope,
    404: problemResponse("No such Quotation, or another Branch's"),
    409: problemResponse(
      "The Quotation was accepted, declined or already replaced, or its Deposit is being paid right now",
    ),
    422: problemResponse("A line names a Service that isn't priced by Quotation"),
  },
});

export const adminInspectionVisitRoute = createRoute({
  method: "post",
  path: "/api/admin/quotation-requests/{id}/inspection-visit",
  summary: "Book a free 30-minute Inspection Visit for a Quotation Request. No Deposit, so it's confirmed at once.",
  security: [{ apiKey: [] }],
  request: { params: IdParams, body: jsonBody(InspectionVisitBody) },
  responses: {
    201: { description: "Booked", ...json(InspectionVisit) },
    400: invalid,
    401: signedOut,
    403: outsideScope,
    404: problemResponse("No such Quotation Request, or another Branch's"),
    409: problemResponse(
      "The request is past waiting, or the time was just taken: nextStarts lists the next free ones",
    ),
    422: problemResponse("The start isn't offered"),
  },
});

export const adminInspectionVisitAvailabilityRoute = createRoute({
  method: "get",
  path: "/api/admin/quotation-requests/{id}/inspection-visit/availability",
  summary: "The starts on one day where a free 30-minute Inspection Visit can be booked for a Quotation Request",
  security: [{ apiKey: [] }],
  request: { params: IdParams, query: InspectionVisitAvailabilityQuery },
  responses: {
    200: { description: "Starts", ...json(InspectionVisitAvailability) },
    400: invalid,
    401: signedOut,
    403: outsideScope,
    404: problemResponse("No such Quotation Request, or another Branch's"),
  },
});
