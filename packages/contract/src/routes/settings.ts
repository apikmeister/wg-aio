import { createRoute, z } from "@hono/zod-openapi";
import { SIZE_CLASSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";

// RM100,000 is far above any Service, so a slipped digit is caught
const MAX_PRICE_SEN = 10_000_000;

export const PriceRate = z
  .strictObject({
    serviceId: z.uuid(),
    sizeClass: z.enum(SIZE_CLASSES),
    priceSen: z.number().int().min(0).max(MAX_PRICE_SEN),
  })
  .openapi("PriceRate");

export const PricesSetting = z
  .strictObject({ rates: z.array(PriceRate).min(1).max(400) })
  .refine((s) => new Set(s.rates.map((r) => `${r.serviceId}:${r.sizeClass}`)).size === s.rates.length, {
    message: "A Service is priced twice for the same Size Class",
    path: ["rates"],
  })
  .openapi("PricesSetting");

const settingsRefusals = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, not the Owner, or the password wasn't re-entered in the last 5 minutes"),
};

export const pricesSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/prices",
  summary:
    "Sets the price of each listed Service at each listed Size Class; the rest keep theirs. Bookings already made keep the prices they were made at. Needs the password re-entered first.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PricesSetting) },
  responses: {
    200: { description: "Saved", content: { "application/json": { schema: PricesSetting } } },
    ...settingsRefusals,
    422: problemResponse(
      "A Service isn't priced by Size Class (unknown-rate), or another save changed the prices first (conflict)",
    ),
  },
});
