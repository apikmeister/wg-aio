import { createRoute, z } from "@hono/zod-openapi";
import {
  BAY_TYPES,
  CAR_BODIES,
  CAR_CONDITIONS,
  CAR_FEATURES,
  DRIVES,
  FUELS,
  GEARBOXES,
  LISTING_STATUSES,
  SERVICE_HISTORIES,
  SERVICE_PRICING,
  SIZE_CLASSES,
} from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { IdParams, PointsRule } from "../shared.js";

const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});

export const ClockNow = z.strictObject({ now: z.iso.datetime() }).openapi("ClockNow");

export const publicClockRoute = createRoute({
  method: "get",
  path: "/api/public/clock",
  summary: "The business clock: the Demo Clock in Demo Mode, real time otherwise. Never cached.",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Now", ClockNow) },
});

// Owner-edited text, one field per language; English is always there
export const Translated = z
  .strictObject({ en: z.string(), ms: z.string().optional(), "zh-CN": z.string().optional() })
  .openapi("Translated");

export const ServiceRate = z
  .strictObject({ sizeClass: z.enum(SIZE_CLASSES), priceSen: z.number().int(), durationMin: z.number().int() })
  .openapi("ServiceRate");

export const CatalogueService = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    name: Translated,
    bayType: z.enum(BAY_TYPES),
    pricing: z.enum(SERVICE_PRICING),
    isAddOn: z.boolean(),
    // empty for Services priced by Quotation
    rates: z.array(ServiceRate),
    // the published "from" price of a Service priced by Quotation, when it has one
    fromSen: z.number().int().nullable(),
  })
  .openapi("CatalogueService");

export const Catalogue = z.strictObject({ services: z.array(CatalogueService) }).openapi("Catalogue");

// the phone is checked on the server as a Malaysian mobile, however it was typed
export const PublicEnquiryBody = z
  .strictObject({
    listingId: z.uuid(),
    name: z.string().trim().min(1).max(100),
    phone: z.string().trim().min(1).max(30),
    wantsTestDrive: z.boolean(),
  })
  .openapi("PublicEnquiryBody");

export const PublicEnquiryReceipt = z.strictObject({ name: z.string() }).openapi("PublicEnquiryReceipt");

export const publicEnquiryRoute = createRoute({
  method: "post",
  path: "/api/public/enquiries",
  summary:
    "A question or test-drive request about a Listing, from the public site. Limited per client IP and per phone. Whether the phone is a known Customer is never said.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PublicEnquiryBody) },
  responses: {
    201: ok("Received", PublicEnquiryReceipt),
    400: problemResponse("Invalid input"),
    403: problemResponse("Not the public site, or no Origin"),
    404: problemResponse("No such Listing on the public site"),
    422: problemResponse("Not a Malaysian mobile number, or the car is sold"),
    429: problemResponse("Too many Enquiries from this IP or for this phone; Retry-After says when"),
  },
});

const clockTime = z.string().regex(/^\d{2}:\d{2}$/);

export const PublicBranch = z
  .strictObject({
    id: z.uuid(),
    code: z.string(),
    name: Translated,
    address: Translated,
    phone: z.string(),
    mapUrl: z.string().nullable(),
    appointmentRecommended: z.boolean(),
    doesFilm: z.boolean(),
    // weekday 0 is Sunday; no times means closed that day
    hours: z.array(
      z.strictObject({
        weekday: z.number().int().min(0).max(6),
        opensAt: clockTime.nullable(),
        closesAt: clockTime.nullable(),
      }),
    ),
    // from today on the Demo Clock, soonest first
    closedDates: z.array(z.strictObject({ date: z.iso.date(), reason: Translated })),
  })
  .openapi("PublicBranch");

export const PublicBranches = z.strictObject({ branches: z.array(PublicBranch) }).openapi("PublicBranches");

export const publicBranchesRoute = createRoute({
  method: "get",
  path: "/api/public/branches",
  summary: "Every Branch with its address, opening hours and closed dates still to come",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Branches", PublicBranches) },
});

export const PublicListingStatus = z.enum(LISTING_STATUSES).exclude(["draft"]);

export const PublicShowroom = z.strictObject({
  name: z.string().openapi({ description: "The selling Company, Wheelersgate Automotives" }),
  phone: z.string().openapi({ description: "Sales, for Call and WhatsApp" }),
  address: Translated,
  mapUrl: z.string().nullable(),
});

const count = z.number().int().nullable();

// everything a buyer reads about a car beyond its title, price and mileage; null means not given
export const CarSpecs = z
  .strictObject({
    variant: z.string().nullable(),
    condition: z.enum(CAR_CONDITIONS),
    registeredYear: count,
    engineCc: count,
    powerHp: count,
    fuel: z.enum(FUELS).nullable(),
    gears: count,
    drive: z.enum(DRIVES).nullable(),
    seats: count,
    doors: count,
    owners: count.openapi({ description: "Owners before Wheelersgate, 0 for none" }),
    serviceHistory: z.enum(SERVICE_HISTORIES).nullable(),
    warrantyUntil: z.iso.date().nullable(),
    importCountry: z
      .string()
      .nullable()
      .openapi({ description: "Recond only: where it came from, as a two-letter country code" }),
    auctionGrade: z.string().nullable().openapi({ description: "Recond only: the grade at auction, like 4.5" }),
    features: z.array(z.enum(CAR_FEATURES)),
    // a union, not .nullable(), so the generated type stays Translated | null
    featuresOther: z.union([Translated, z.null()]).openapi({ description: "Anything not in the features list" }),
  })
  .openapi("CarSpecs");

export const CarFinance = z
  .strictObject({
    rateBp: z.number().int().openapi({ description: "Flat yearly interest in basis points, 300 = 3.00%" }),
    downPct: z.number().int(),
    years: z.number().int(),
  })
  .openapi("CarFinance", { description: "The showroom's starting point for a monthly estimate" });

export const PublicListing = z
  .strictObject({
    id: z.uuid(),
    status: PublicListingStatus,
    title: z.string(),
    make: z.string().nullable(),
    model: z.string().nullable(),
    year: z.number().int().nullable(),
    priceSen: z.number().int(),
    mileageKm: z.number().int(),
    body: z.enum(CAR_BODIES),
    colour: z.string().nullable(),
    transmission: z.enum(GEARBOXES),
    description: Translated,
    specs: CarSpecs,
    // oldest first; lasting paths on this site that redirect to short-lived links
    photos: z.array(z.strictObject({ id: z.uuid(), url: z.string() })),
    finance: CarFinance,
    listedAt: z.iso.datetime().nullable().openapi({ description: "First time it went on this site" }),
    wasPriceSen: z
      .number()
      .int()
      .nullable()
      .openapi({ description: "The price before its latest cut; null if it was never cut, or was raised since" }),
    priceCutAt: z.iso.datetime().nullable(),
    showroom: PublicShowroom.nullable().openapi({
      description: "Where buyers call, WhatsApp or visit; null until the selling Company has a phone and address",
    }),
  })
  .openapi("PublicListing");

export const PublicListings = z.strictObject({ listings: z.array(PublicListing) }).openapi("PublicListings");

export const publicListingsRoute = createRoute({
  method: "get",
  path: "/api/public/listings",
  summary: "The cars for sale on the public site: Available first, then Reserved, then Sold, cheapest first in each",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Listings", PublicListings) },
});

export const publicListingRoute = createRoute({
  method: "get",
  path: "/api/public/listings/{id}",
  summary: "One car on the public site, for the Listing drawer and page",
  security: [{ apiKey: [] }],
  request: { params: IdParams },
  responses: {
    200: ok("Listing", PublicListing),
    400: problemResponse("Invalid input"),
    404: problemResponse("No such Listing on the public site"),
  },
});

export const publicListingPhotoRoute = createRoute({
  method: "get",
  path: "/api/public/listings/{id}/photos/{photoId}",
  summary: "Sends the browser on to a link to one of a public Listing's photos that lasts 5 minutes",
  security: [{ apiKey: [] }],
  request: {
    params: z.strictObject({
      id: z.uuid().openapi({ param: { name: "id", in: "path" } }),
      photoId: z.uuid().openapi({ param: { name: "photoId", in: "path" } }),
    }),
  },
  responses: {
    302: { description: "To the photo", headers: { Location: { schema: { type: "string" } } } },
    400: problemResponse("Invalid input"),
    404: problemResponse("No such photo of a Listing on the public site"),
  },
});

export const PublicBookingTerms = z
  .strictObject({
    version: z.number().int(),
    body: Translated,
    publishedAt: z.iso.datetime(),
    // the rules behind the wording, so every page can state them the same way
    cutoffHours: z.number().int(),
    depositRule: z.strictObject({
      refundBeforeCutoff: z.boolean(),
      keepInsideCutoff: z.boolean(),
      keepOnNoShow: z.boolean(),
    }),
    deposit: z.strictObject({
      fixedSen: z.number().int(),
      minBookingSen: z
        .number()
        .int()
        .openapi({ description: "Bookings below this, after any Tier discount, pay none" }),
    }),
    holdMinutes: z.number().int().openapi({ description: "How long an unpaid Deposit holds the time" }),
  })
  .openapi("PublicBookingTerms");

export const publicBookingTermsRoute = createRoute({
  method: "get",
  path: "/api/public/booking-terms",
  summary: "The Booking Terms in force now, in every language they're written in",
  security: [{ apiKey: [] }],
  responses: {
    200: ok("Booking Terms", PublicBookingTerms),
    404: problemResponse("No Booking Terms published yet"),
  },
});

export const PublicPoints = z
  .strictObject({
    detailingPointsPerRm: z.number().int(),
    carRmPerPoint: z.number().int(),
    carDiscountCapSen: z.number().int().openapi({ description: "The most Points can take off one car" }),
    pointsRule: PointsRule,
  })
  .openapi("PublicPoints");

export const publicPointsRoute = createRoute({
  method: "get",
  path: "/api/public/points",
  summary: "How Points are earned and spent at both Companies, before any Tier's extra",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Points rules", PublicPoints) },
});

export const publicCatalogueRoute = createRoute({
  method: "get",
  path: "/api/public/catalogue",
  summary: "The Services the public can see, with price and duration per Size Class",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Catalogue", Catalogue) },
});
