import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, SIZE_CLASSES, TIERS } from "../enums.js";
import { TERMS_TEXT_MAX } from "../limits.js";
import type { Tier } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { Myt } from "../shared.js";
import { Translated } from "./public.js";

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

export const settingsRefusals = {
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

export const ownerReads = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, or not the Owner"),
};

const TermsText = z.string().trim().min(1).max(TERMS_TEXT_MAX);

// the same schema under each of these keys, and no others
const eachOf = <K extends string, S extends z.ZodType>(keys: readonly K[], schema: S) =>
  z.strictObject(Object.fromEntries(keys.map((k) => [k, schema])) as Record<K, S>);

export const TermsDepositRule = z
  .strictObject({
    refundBeforeCutoff: z.boolean(),
    keepInsideCutoff: z.boolean(),
    keepOnNoShow: z.boolean(),
  })
  .openapi("TermsDepositRule");

export const NewBookingTerms = z
  .strictObject({
    // the latest version when the Owner started writing, null for the first; refused if another came since
    replaces: z.number().int().min(1).nullable(),
    body: eachOf(LANGUAGES, TermsText),
    cutoffHours: z.number().int().min(1).max(168),
    depositRule: TermsDepositRule,
  })
  .openapi("NewBookingTerms");

export const BookingTermsVersionView = z
  .strictObject({
    id: z.uuid(),
    version: z.number().int(),
    body: Translated,
    cutoffHours: z.number().int(),
    depositRule: TermsDepositRule,
    publishedAt: Myt,
    inForce: z.boolean(),
    // Bookings made under this version, and Customers who accepted it
    bookings: z.number().int(),
    customers: z.number().int(),
  })
  .openapi("BookingTermsVersionView");

export const BookingTermsVersions = z
  .strictObject({ versions: z.array(BookingTermsVersionView).openapi({ description: "Newest first" }) })
  .openapi("BookingTermsVersions");

export const bookingTermsSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/booking-terms",
  summary: "Every Booking Terms version, newest first, with how many Bookings and Customers accepted each",
  security: [{ apiKey: [] }],
  responses: {
    200: { description: "Versions", content: { "application/json": { schema: BookingTermsVersions } } },
    ...ownerReads,
  },
});

export const publishBookingTermsRoute = createRoute({
  method: "post",
  path: "/api/admin/settings/booking-terms",
  summary:
    "Publishes a new Booking Terms version, in force at once. Bookings already made keep the version they accepted. Needs the password re-entered first.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(NewBookingTerms) },
  responses: {
    201: { description: "Published", content: { "application/json": { schema: BookingTermsVersionView } } },
    ...settingsRefusals,
    422: problemResponse("Another version was published after the one this replaces (conflict)"),
  },
});

const whole = (max: number, min = 0) => z.number().int().min(min).max(max);

export const TierNumbers = z
  .strictObject({
    threshold: whole(10_000_000),
    discountPct: whole(100),
    // to the hundredth, so earned Points stay exact
    multiplier: z.number().min(1).max(10).multipleOf(0.01),
  })
  .openapi("TierNumbers");

type Tiers = Record<Tier, z.infer<typeof TierNumbers>>;
const climbs = (t: Tiers, pick: (n: z.infer<typeof TierNumbers>) => number, strictly: boolean) => {
  const values = TIERS.map((tier) => pick(t[tier]));
  return values.every((v, i) => i === 0 || (strictly ? v > values[i - 1]! : v >= values[i - 1]!));
};

export const ClubSettings = z
  .strictObject({
    earn: z.strictObject({
      detailingPointsPerRm: whole(100, 1),
      carRmPerPoint: whole(100_000, 1),
    }),
    tiers: eachOf(TIERS, TierNumbers)
      .refine((t) => t.silver.threshold === 0, { message: "Silver starts at 0", path: ["silver", "threshold"] })
      .refine((t) => climbs(t, (n) => n.threshold, true), { message: "Each Tier needs more Points than the last" })
      .refine((t) => climbs(t, (n) => n.discountPct, false), { message: "A higher Tier can't give less discount" })
      .refine((t) => climbs(t, (n) => n.multiplier, false), { message: "A higher Tier can't earn less" }),
    // how long newly earned Points stay Pending
    pendingDays: z.strictObject({ job: whole(90, 1), car: whole(90, 1) }),
    expiryMonths: whole(120, 1),
    deposits: z.strictObject({
      bookingFixedSen: whole(MAX_PRICE_SEN),
      bookingMinSen: whole(MAX_PRICE_SEN),
      quotationPct: whole(100),
    }),
    // whole ringgit, so the cap is a whole number of Points steps
    carDiscountCapSen: whole(MAX_PRICE_SEN).multipleOf(100),
    referralPoints: whole(100_000),
    vouchers: z.strictObject({ months: whole(60, 1), cancelledReturnDays: whole(365, 1) }),
  })
  .openapi("ClubSettings");

export const clubSettingsRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/club",
  summary: "The WG Club numbers in use now",
  security: [{ apiKey: [] }],
  responses: {
    200: { description: "WG Club numbers", content: { "application/json": { schema: ClubSettings } } },
    ...ownerReads,
  },
});

export const putClubSettingsRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/club",
  summary:
    "Sets every WG Club number for what happens from now on. Points, Vouchers and Bookings already made keep the numbers they were made with. Needs the password re-entered first.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ClubSettings) },
  responses: {
    200: { description: "Saved", content: { "application/json": { schema: ClubSettings } } },
    ...settingsRefusals,
    422: problemResponse("Another save got in the way; try again (conflict)"),
  },
});
