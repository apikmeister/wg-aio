import { createRoute, z } from "@hono/zod-openapi";
import { BAY_TYPES, SERVICE_PRICING, SIZE_CLASSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";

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

export const publicCatalogueRoute = createRoute({
  method: "get",
  path: "/api/public/catalogue",
  summary: "The Services the public can see, with price and duration per Size Class",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Catalogue", Catalogue) },
});
