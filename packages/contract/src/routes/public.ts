import { createRoute, z } from "@hono/zod-openapi";
import { BAY_TYPES, SERVICE_PRICING, SIZE_CLASSES } from "../enums.js";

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

export const publicCatalogueRoute = createRoute({
  method: "get",
  path: "/api/public/catalogue",
  summary: "The Services the public can see, with price and duration per Size Class",
  security: [{ apiKey: [] }],
  responses: { 200: ok("Catalogue", Catalogue) },
});
