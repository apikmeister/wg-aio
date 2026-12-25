import { createRoute, z } from "@hono/zod-openapi";
import {
  BOOKING_STATUSES,
  HELD_POINTS_REASONS,
  JOB_STEPS,
  LANGUAGES,
  SIZE_CLASSES,
  THEME_CHOICES,
  TIERS,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { CursorQuery } from "../shared.js";
import { Me } from "./auth.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const noQuery = z.strictObject({});

// owner-edited text, one field per language; English is always there
export const LocalText = z
  .strictObject({ en: z.string(), ms: z.string().optional(), "zh-CN": z.string().optional() })
  .openapi("LocalText");

export const BranchRef = z.strictObject({ id: z.uuid(), code: z.string(), name: LocalText }).openapi("BranchRef");

export const Warranty = z
  .strictObject({ product: z.string(), coverage: z.string(), startsOn: z.iso.date(), endsOn: z.iso.date() })
  .openapi("Warranty");

export const OwnedVehicle = z
  .strictObject({
    id: z.uuid(),
    plate: z.string().nullable(),
    make: z.string().nullable(),
    model: z.string().nullable(),
    colour: z.string().nullable(),
    year: z.number().int().nullable(),
    sizeClass: z.enum(SIZE_CLASSES),
    ownership: z.literal("owned"),
    warranties: z.array(Warranty),
    // overdue is decided on the server, against the Demo Clock: past its due day and not paused
    careReminder: z.strictObject({ dueOn: z.iso.date(), paused: z.boolean(), overdue: z.boolean() }).nullable(),
  })
  .openapi("OwnedVehicle");

// a plate this Customer added that is still in someone else's Garage, so nothing else about the car
export const HeldVehicle = z
  .strictObject({ id: z.uuid(), plate: z.string().nullable(), ownership: z.literal("held") })
  .openapi("HeldVehicle");

export const VehicleSummary = z.discriminatedUnion("ownership", [OwnedVehicle, HeldVehicle]).openapi("VehicleSummary");

export const HeldPoints = z
  .strictObject({
    points: z.number().int(),
    reason: z.enum(HELD_POINTS_REASONS),
    // when a payment's hold lets go; null while a Refund Request is open
    until: z.iso.datetime().nullable(),
  })
  .openapi("HeldPoints");

export const PointsSummary = z
  .strictObject({
    spendable: z.number().int(),
    pending: z.number().int(),
    qualifying: z.number().int(),
    soonestExpiry: z.strictObject({ points: z.number().int(), expiresAt: z.iso.datetime() }).nullable(),
    soonestAvailable: z.strictObject({ points: z.number().int(), availableAt: z.iso.datetime() }).nullable(),
    nextTier: z.strictObject({ tier: z.enum(TIERS), qualifying: z.number().int() }).nullable(),
    // Points that can't be spent for now, and why, so a low balance can be explained
    held: z.array(HeldPoints),
    // Points Debt, which every new earning pays off first
    debt: z.number().int(),
  })
  .openapi("PointsSummary");

export const NextVisit = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    status: z.enum(BOOKING_STATUSES),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    branch: BranchRef,
    vehicle: z.strictObject({
      id: z.uuid(),
      plate: z.string().nullable(),
      make: z.string().nullable(),
      model: z.string().nullable(),
    }),
  })
  .openapi("NextVisit");

export const ClubHome = z
  .strictObject({
    tier: z.enum(TIERS),
    points: PointsSummary,
    nextVisit: NextVisit.nullable(),
    vehicles: z.array(VehicleSummary),
    // the Points this Member found waiting at their first sign-in, until that notification is read
    claim: z.strictObject({ points: z.number().int(), notificationId: z.uuid() }).nullable(),
  })
  .openapi("ClubHome");

export const GarageJob = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    step: z.enum(JOB_STEPS),
    branch: BranchRef,
    start: z.iso.datetime(),
    collectedAt: z.iso.datetime().nullable(),
    services: z.array(LocalText),
  })
  .openapi("GarageJob");

export const OwnedVehicleDetail = OwnedVehicle.extend({
  jobs: z.array(GarageJob).openapi({ description: "The latest Jobs first, one page of them" }),
  jobsNextCursor: z.string().nullable().openapi({ description: "For the older Jobs; null when there are none" }),
}).openapi("OwnedVehicleDetail");

export const GarageJobPage = z
  .strictObject({ jobs: z.array(GarageJob), nextCursor: z.string().nullable() })
  .openapi("GarageJobPage");

export const VehicleDetail = z
  .discriminatedUnion("ownership", [OwnedVehicleDetail, HeldVehicle])
  .openapi("VehicleDetail");

export const Garage = z.strictObject({ vehicles: z.array(VehicleSummary) }).openapi("Garage");

export const clubVehiclesRoute = createRoute({
  method: "get",
  path: "/api/club/vehicles",
  summary: "The signed-in Customer's Garage, held plates included",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: {
    200: { description: "Garage", ...json(Garage) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
  },
});

export const clubVehicleRoute = createRoute({
  method: "get",
  path: "/api/club/vehicles/{vehicleId}",
  summary: "One Vehicle in the Garage, with its Jobs, Warranties and Care Reminder",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ vehicleId: z.uuid() }), query: noQuery },
  responses: {
    200: { description: "Vehicle", ...json(VehicleDetail) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    404: problemResponse("Not in this Customer's Garage"),
  },
});

export const clubVehicleJobsRoute = createRoute({
  method: "get",
  path: "/api/club/vehicles/{vehicleId}/jobs",
  summary: "Older Jobs of one owned Vehicle, latest first, a page at a time after the ones its detail came with",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ vehicleId: z.uuid() }), query: CursorQuery },
  responses: {
    200: { description: "A page of Jobs", ...json(GarageJobPage) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    404: problemResponse("Not a Vehicle this Customer owns"),
  },
});

// letters and digits, with spaces or hyphens between, as on a number plate
export const Plate = z
  .string()
  .trim()
  .min(1)
  .max(16)
  .regex(/^[A-Za-z0-9]+(?:[ -]+[A-Za-z0-9]+)*$/);

export const VehicleCreateBody = z
  .strictObject({
    plate: Plate,
    make: z.string().trim().min(1).max(40),
    model: z.string().trim().min(1).max(60),
    colour: z.string().trim().min(1).max(40).optional(),
    sizeClass: z.enum(SIZE_CLASSES),
  })
  .openapi("VehicleCreateBody");

export const clubVehicleCreateRoute = createRoute({
  method: "post",
  path: "/api/club/vehicles",
  summary:
    "Add a Vehicle to the signed-in Customer's Garage. A plate already in someone else's Garage is held until Front Desk confirms the transfer at check-in.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(VehicleCreateBody) },
  responses: {
    201: { description: "Added, or held", ...json(VehicleSummary) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the club site, or no Origin"),
    404: problemResponse("Not a Member"),
    409: problemResponse("The plate is already in this Customer's Garage"),
    422: problemResponse("That Vehicle can't be added"),
  },
});

export const clubBookingQrRoute = createRoute({
  method: "get",
  path: "/api/club/bookings/{bookingId}/qr",
  summary:
    "The check-in QR for a confirmed Booking, as SVG. It holds an opaque token only, the same on every fetch until it's revoked.",
  security: [{ apiKey: [] }],
  request: { params: z.strictObject({ bookingId: z.uuid() }), query: noQuery },
  responses: {
    200: { description: "QR code", content: { "image/svg+xml": { schema: z.string() } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    404: problemResponse("Not this Customer's Booking"),
    409: problemResponse("The Booking isn't waiting for check-in"),
  },
});

export const clubHomeRoute = createRoute({
  method: "get",
  path: "/api/club/home",
  summary: "The signed-in Customer's Tier, Points summary, next visit and Garage",
  security: [{ apiKey: [] }],
  request: { query: noQuery },
  responses: {
    200: { description: "Home", ...json(ClubHome) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
  },
});

const preferences = z.strictObject({
  uiLanguage: z.enum(LANGUAGES).optional(),
  theme: z.enum(THEME_CHOICES).optional(),
});

export const PREFERENCE_FIELDS = preferences.keyof().options;

export const PreferencesBody = preferences
  .refine((b) => PREFERENCE_FIELDS.some((k) => b[k] !== undefined), { message: "Nothing to save" })
  .openapi("PreferencesBody");

export const clubPreferencesRoute = createRoute({
  method: "put",
  path: "/api/club/profile/preferences",
  summary: "Save the signed-in Member's interface language and theme to their Login",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PreferencesBody) },
  responses: {
    200: { description: "Signed in", ...json(Me) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    404: problemResponse("Not a Member"),
  },
});
