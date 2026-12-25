import { createRoute, z } from "@hono/zod-openapi";
import { BAY_TYPES, CLOSED_DATE_KINDS, COMPANY_CODES, SIZE_CLASSES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { BranchRef } from "./club.js";
import { CarFinance, Translated } from "./public.js";
import { ownerReads, PriceRate } from "./settings.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

const ownerSaves = {
  400: problemResponse("Invalid input"),
  401: problemResponse("Not signed in"),
  403: problemResponse("Not the admin site, or not the Owner"),
};

const distinct = <T>(items: T[], key: (item: T) => unknown) => new Set(items.map(key)).size === items.length;

// English always, the other languages when the Owner has them
const text = (max: number) =>
  z.strictObject({
    en: z.string().trim().min(1).max(max),
    ms: z.string().trim().min(1).max(max).optional(),
    "zh-CN": z.string().trim().min(1).max(max).optional(),
  });

export const SettingsService = z
  .strictObject({ id: z.uuid(), code: z.string(), name: Translated })
  .openapi("SettingsService");

export const PricesSettingView = z
  .strictObject({ services: z.array(SettingsService), rates: z.array(PriceRate) })
  .openapi("PricesSettingView");

export const pricesSettingViewRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/prices",
  summary: "Every Size Class price of each Service priced by Size Class",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Prices", ...json(PricesSettingView) }, ...ownerReads },
});

// a week of work is far past any Service, so a slipped digit is caught
const MAX_DURATION_MIN = 7 * 24 * 60;

export const DurationRate = z
  .strictObject({
    serviceId: z.uuid(),
    sizeClass: z.enum(SIZE_CLASSES),
    durationMin: z.number().int().min(1).max(MAX_DURATION_MIN),
  })
  .openapi("DurationRate");

export const DurationsSetting = z
  .strictObject({ rates: z.array(DurationRate).min(1).max(400) })
  .refine((s) => distinct(s.rates, (r) => `${r.serviceId}:${r.sizeClass}`), {
    message: "A Service has two durations for the same Size Class",
    path: ["rates"],
  })
  .openapi("DurationsSetting");

export const DurationsSettingView = z
  .strictObject({ services: z.array(SettingsService), rates: z.array(DurationRate) })
  .openapi("DurationsSettingView");

export const durationsSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/durations",
  summary: "Every Size Class duration of each Service priced by Size Class",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Durations", ...json(DurationsSettingView) }, ...ownerReads },
});

export const putDurationsSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/durations",
  summary:
    "Sets the duration of each listed Service at each listed Size Class; the rest keep theirs. Bookings already made keep the durations they were made with.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(DurationsSetting) },
  responses: {
    200: { description: "Saved", ...json(DurationsSetting) },
    ...ownerSaves,
    422: problemResponse(
      "A Service isn't priced by Size Class (unknown-rate), or another save got in first (conflict)",
    ),
  },
});

const ClockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
  .openapi({ example: "09:30", description: "Malaysia time, HH:MM" });

export const BranchDayHours = z
  .strictObject({
    branchId: z.uuid(),
    weekday: z.number().int().min(0).max(6).openapi({ description: "0 is Sunday" }),
    opensAt: ClockTime.nullable(),
    closesAt: ClockTime.nullable(),
  })
  .refine((h) => (h.opensAt === null) === (h.closesAt === null), {
    message: "Give both times, or neither for a closed day",
    path: ["closesAt"],
  })
  .refine((h) => h.opensAt === null || h.closesAt === null || h.opensAt < h.closesAt, {
    message: "Closes before it opens",
    path: ["closesAt"],
  })
  .openapi("BranchDayHours");

export const BranchHoursSetting = z
  .strictObject({ hours: z.array(BranchDayHours).min(1).max(350) })
  .refine((s) => distinct(s.hours, (h) => `${h.branchId}:${h.weekday}`), {
    message: "A Branch has two rows for the same weekday",
    path: ["hours"],
  })
  .openapi("BranchHoursSetting");

export const BranchHoursSettingView = z
  .strictObject({ branches: z.array(BranchRef), hours: z.array(BranchDayHours) })
  .openapi("BranchHoursSettingView");

export const branchHoursSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/branch-hours",
  summary: "Each Branch's opening hours for each weekday",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Opening hours", ...json(BranchHoursSettingView) }, ...ownerReads },
});

export const putBranchHoursSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/branch-hours",
  summary:
    "Sets the listed weekdays' opening hours; the rest keep theirs. Bookings already made keep their Bay time; new ones follow the new hours.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(BranchHoursSetting) },
  responses: {
    200: { description: "Saved", ...json(BranchHoursSetting) },
    ...ownerSaves,
    422: problemResponse("No such Branch (unknown-branch), or another save got in first (conflict)"),
  },
});

const ClosedReason = text(200);

export const ClosedDateView = z
  .strictObject({
    id: z.uuid(),
    date: z.iso.date(),
    kind: z.enum(CLOSED_DATE_KINDS),
    // null closes every Branch
    branch: BranchRef.nullable(),
    reason: Translated,
    // whether the signed-in Staff member may change it; days gone by are fixed
    editable: z.boolean(),
  })
  .openapi("ClosedDateView");

export const ClosedDates = z
  .strictObject({ closedDates: z.array(ClosedDateView).openapi({ description: "By date" }) })
  .openapi("ClosedDates");

export const closedDatesSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/closed-dates",
  summary:
    "Public holidays and Branch closed dates. The Owner sees and edits them all; a Branch Manager sees those that close their Branch and edits only its own closed dates.",
  security: [{ apiKey: [] }],
  responses: {
    200: { description: "Closed dates", ...json(ClosedDates) },
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or neither the Owner nor a Branch Manager"),
  },
});

export const PublicHolidaysSetting = z
  .strictObject({
    holidays: z
      .array(
        z.strictObject({
          date: z.iso.date(),
          // null for a national holiday; a state holiday names each Branch it closes
          branchId: z.uuid().nullable(),
          reason: ClosedReason,
        }),
      )
      .max(500),
  })
  .refine((s) => distinct(s.holidays, (h) => `${h.branchId}:${h.date}`), {
    message: "The same day is listed twice for the same Branches",
    path: ["holidays"],
  })
  .openapi("PublicHolidaysSetting");

export const putPublicHolidaysRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/closed-dates/holidays",
  summary:
    "Replaces the public holidays from today on with this list. Days gone by stay as they are, whether sent back unchanged or left out. Branch closed dates are left alone, and Bookings already made stay where they are.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(PublicHolidaysSetting) },
  responses: {
    200: { description: "Saved", ...json(PublicHolidaysSetting) },
    ...ownerSaves,
    422: problemResponse(
      "No such Branch (unknown-branch), a Branch already has its own closed date that day (already-closed), a day gone by is added or reworded (past-date), or another save got in first (conflict)",
    ),
  },
});

export const BranchClosedDatesSetting = z
  .strictObject({
    dates: z.array(z.strictObject({ date: z.iso.date(), reason: ClosedReason })).max(366),
  })
  .refine((s) => distinct(s.dates, (d) => d.date), { message: "A day is listed twice", path: ["dates"] })
  .openapi("BranchClosedDatesSetting");

export const BranchParams = z.strictObject({
  branchId: z.uuid().openapi({ param: { name: "branchId", in: "path" } }),
});

export const putBranchClosedDatesRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/closed-dates/branches/{branchId}",
  summary:
    "Replaces one Branch's own closed dates from today on with this list. Days gone by stay as they are, whether sent back unchanged or left out. Public holidays and other Branches are left alone, and Bookings already made stay where they are.",
  security: [{ apiKey: [] }],
  request: { params: BranchParams, body: jsonBody(BranchClosedDatesSetting) },
  responses: {
    200: { description: "Saved", ...json(BranchClosedDatesSetting) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, or neither the Owner nor this Branch's Manager"),
    404: problemResponse("No such Branch"),
    422: problemResponse(
      "A public holiday already closes the Branch that day (already-closed), a day gone by is added or reworded (past-date), or another save got in first (conflict)",
    ),
  },
});

const BayCode = z
  .string()
  .regex(/^[A-Z0-9]{1,8}$/)
  .openapi({ example: "G2" });

export const BayRow = z
  .strictObject({ id: z.uuid(), branchId: z.uuid(), code: BayCode, type: z.enum(BAY_TYPES), active: z.boolean() })
  .openapi("BayRow");

export const BayEdit = BayRow.extend({
  id: z.uuid().nullable().openapi({ description: "Null for a new Bay" }),
}).openapi("BayEdit");

export const BaysSetting = z
  .strictObject({ bays: z.array(BayEdit).min(1).max(200) })
  .refine(
    (s) =>
      distinct(
        s.bays.flatMap((b) => (b.id ? [b.id] : [])),
        (id) => id,
      ),
    {
      message: "A Bay is listed twice",
      path: ["bays"],
    },
  )
  .refine((s) => distinct(s.bays, (b) => `${b.branchId}:${b.code}`), {
    message: "Two Bays at a Branch share a code",
    path: ["bays"],
  })
  .openapi("BaysSetting");

export const BaysSettingView = z
  .strictObject({ branches: z.array(BranchRef), bays: z.array(BayRow) })
  .openapi("BaysSettingView");

export const baysSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/bays",
  summary: "Every Bay at every Branch, active or not",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Bays", ...json(BaysSettingView) }, ...ownerReads },
});

export const putBaysSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/bays",
  summary:
    "Adds the listed Bays without an id and changes those with one; the rest keep theirs. A Bay is never deleted, only deactivated, and not while it still has Bay time to come.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(BaysSetting) },
  responses: {
    200: { description: "Saved, with the new Bays' ids", ...json(BaysSettingView.pick({ bays: true })) },
    ...ownerSaves,
    422: problemResponse(
      "No such Branch (unknown-branch) or Bay (unknown-bay), a code already used at the Branch (bay-code-taken), a Bay with Bay time to come can't be deactivated or change type (bay-in-use), or another save got in first (conflict)",
    ),
  },
});

export const BranchOffer = z
  .strictObject({ branchId: z.uuid(), serviceIds: z.array(z.uuid()).max(100) })
  .refine((o) => distinct(o.serviceIds, (id) => id), { message: "A Service is listed twice", path: ["serviceIds"] })
  .openapi("BranchOffer");

export const BranchServicesSetting = z
  .strictObject({ offers: z.array(BranchOffer).min(1).max(50) })
  .refine((s) => distinct(s.offers, (o) => o.branchId), { message: "A Branch is listed twice", path: ["offers"] })
  .openapi("BranchServicesSetting");

export const BranchServicesSettingView = z
  .strictObject({
    branches: z.array(BranchRef),
    services: z.array(SettingsService),
    offers: z.array(BranchOffer),
  })
  .openapi("BranchServicesSettingView");

export const branchServicesSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/branch-services",
  summary: "The Services each Branch offers",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Services offered", ...json(BranchServicesSettingView) }, ...ownerReads },
});

export const putBranchServicesSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/branch-services",
  summary:
    "Sets exactly which Services each listed Branch offers; unlisted Branches keep theirs. A Service can't be dropped from a Branch while a Booking to come there still has it.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(BranchServicesSetting) },
  responses: {
    200: { description: "Saved", ...json(BranchServicesSetting) },
    ...ownerSaves,
    422: problemResponse(
      "No such Branch (unknown-branch) or Service (unknown-service), a Booking to come still has a dropped Service (service-in-use), or another save got in first (conflict)",
    ),
  },
});

export const CareReminderSetting = z
  .strictObject({ months: z.number().int().min(1).max(24) })
  .openapi("CareReminderSetting", {
    description: "How long after collection a Ceramic Coating's Care Reminder falls due",
  });

export const careReminderSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/care-reminder",
  summary: "The Care Reminder interval in use",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Interval", ...json(CareReminderSetting) }, ...ownerReads },
});

export const putCareReminderSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/care-reminder",
  summary: "Sets the Care Reminder interval for Jobs collected from now on. Reminders already set keep their due date.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(CareReminderSetting) },
  responses: {
    200: { description: "Saved", ...json(CareReminderSetting) },
    ...ownerSaves,
    422: problemResponse("Another save got in first (conflict)"),
  },
});

// RM100,000 is far above any Reward, so a slipped digit is caught
const MAX_VOUCHER_SEN = 10_000_000;

export const RewardCovers = z
  .union([
    z.strictObject({ valueSen: z.number().int().min(1).max(MAX_VOUCHER_SEN) }),
    z.strictObject({ serviceId: z.uuid() }),
  ])
  .openapi("RewardCovers", { description: "A value off the bill, or one Service" });

export const RewardRow = z
  .strictObject({
    id: z.uuid(),
    // where its Voucher can be used
    company: z.enum(COMPANY_CODES),
    name: text(100),
    description: text(500),
    pointsCost: z.number().int().min(1).max(1_000_000),
    covers: RewardCovers,
    active: z.boolean(),
  })
  .openapi("RewardRow");

export const RewardEdit = RewardRow.extend({
  id: z.uuid().nullable().openapi({ description: "Null for a new Reward" }),
}).openapi("RewardEdit");

export const RewardsSetting = z
  .strictObject({ rewards: z.array(RewardEdit).min(1).max(200) })
  .refine(
    (s) =>
      distinct(
        s.rewards.flatMap((r) => (r.id ? [r.id] : [])),
        (id) => id,
      ),
    {
      message: "A Reward is listed twice",
      path: ["rewards"],
    },
  )
  .openapi("RewardsSetting");

export const RewardSettingsRow = RewardRow.extend({
  // once one has, its name, what it covers and its company stay as they are
  issued: z.boolean().openapi({ description: "Whether a Voucher has been got from it" }),
}).openapi("RewardSettingsRow");

export const RewardsSettingView = z
  .strictObject({ services: z.array(SettingsService), rewards: z.array(RewardSettingsRow) })
  .openapi("RewardsSettingView");

export const rewardsSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/rewards",
  summary:
    "The Rewards catalogue, active or not, with whether a Voucher has been got from each and the Services a Reward can cover",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Rewards", ...json(RewardsSettingView) }, ...ownerReads },
});

export const putRewardsSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/rewards",
  summary:
    "Adds the listed Rewards without an id and changes those with one; the rest keep theirs. A Reward is never deleted, only deactivated. Once a Voucher has been got from one, its name, what it covers and its company stay as they are; the Owner deactivates it and adds a new one instead.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(RewardsSetting) },
  responses: {
    200: { description: "Saved, with the new Rewards' ids", ...json(z.strictObject({ rewards: z.array(RewardRow) })) },
    ...ownerSaves,
    422: problemResponse(
      "No such Reward (unknown-reward), Service (unknown-service) or Company (unknown-company), a Voucher has been got from a Reward whose name, cover or company changes (reward-issued), or another save got in first (conflict)",
    ),
  },
});

// only the size is checked here; the server names a field that's blank or malformed
const ContactAddress = z.strictObject({
  en: z.string().max(200),
  ms: z.string().max(200).optional(),
  "zh-CN": z.string().max(200).optional(),
});

export const ShowroomContactSetting = z
  .strictObject({
    phone: z.string().nullable().openapi({ description: "Sales, for Call and WhatsApp" }),
    address: ContactAddress.nullable(),
    mapUrl: z.string().nullable(),
    finance: CarFinance,
  })
  .openapi("ShowroomContactSetting", {
    description:
      "Where buyers reach Wheelersgate Automotives; public Listings show it once there's a phone and address",
  });

export const ShowroomContactBody = z
  .strictObject({
    phone: z.string().max(30).openapi({ description: "A Malaysian mobile in any usual spelling, saved as +60…" }),
    address: ContactAddress,
    mapUrl: z.string().max(500).nullable().openapi({ description: "An https link, or null for none" }),
    // Malaysian hire purchase runs at most 9 years
    finance: z.strictObject({
      rateBp: z.number().int().min(0).max(3_000),
      downPct: z.number().int().min(0).max(90),
      years: z.number().int().min(1).max(9),
    }),
  })
  .openapi("ShowroomContactBody");

export const showroomContactSettingRoute = createRoute({
  method: "get",
  path: "/api/admin/settings/showroom-contact",
  summary: "The showroom's sales number, address, map link and monthly estimate",
  security: [{ apiKey: [] }],
  responses: { 200: { description: "Contact", ...json(ShowroomContactSetting) }, ...ownerReads },
});

export const putShowroomContactSettingRoute = createRoute({
  method: "put",
  path: "/api/admin/settings/showroom-contact",
  summary: "Sets the showroom's sales number, address, map link and monthly estimate that public Listings show",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(ShowroomContactBody) },
  responses: {
    200: { description: "Saved", ...json(ShowroomContactSetting) },
    ...ownerSaves,
    422: problemResponse(
      "Not a Malaysian mobile, a blank address or a map link that isn't https (validation, naming each field), or another save got in first (conflict)",
    ),
  },
});
