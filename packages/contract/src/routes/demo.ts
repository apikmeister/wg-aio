import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, MESSAGE_CHANNELS, SITES, STAFF_ROLES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { Phone } from "./auth.js";

const json = <T extends z.ZodType>(schema: T) => ({ required: true, content: { "application/json": { schema } } });
const ok = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const Token = z.string().min(20).max(100);
const gated = problemResponse("Demo Mode is off (404) or there's no valid access cookie (403)");

export const DemoEnterBody = z.strictObject({ code: z.string().min(1).max(200) }).openapi("DemoEnterBody");

export const demoEnterRoute = createRoute({
  method: "post",
  path: "/api/demo/enter",
  summary: "Check the Access Code and set the access cookie for this site",
  security: [{ apiKey: [] }],
  request: { body: json(DemoEnterBody) },
  responses: {
    204: { description: "Access cookie set" },
    400: problemResponse("Invalid input"),
    401: problemResponse("Wrong Access Code"),
    404: problemResponse("Demo Mode is off"),
    429: problemResponse("Too many wrong codes from this IP"),
  },
});

export const demoAccessCheckRoute = createRoute({
  method: "post",
  path: "/api/demo/access-check",
  summary: "Is this visitor's access cookie valid for this site? apps/web asks before serving any page.",
  security: [{ apiKey: [] }],
  responses: { 204: { description: "Valid" }, 403: gated, 404: gated },
});

export const DemoHopBody = z.strictObject({ site: z.enum(SITES) }).openapi("DemoHopBody");
export const DemoHop = z
  .strictObject({ token: Token, expiresInSeconds: z.number().int() })
  .openapi("DemoHop", { description: "Open https://<site>/enter/hop?t=<token> within the time" });

export const demoHopRoute = createRoute({
  method: "post",
  path: "/api/demo/hop",
  summary: "A one-use token that carries this visitor's access to another site",
  security: [{ apiKey: [] }],
  request: { body: json(DemoHopBody) },
  responses: { 200: ok("Token issued", DemoHop), 400: problemResponse("Invalid input"), 403: gated, 404: gated },
});

export const DemoHopRedeemBody = z.strictObject({ token: Token }).openapi("DemoHopRedeemBody");

export const demoHopRedeemRoute = createRoute({
  method: "post",
  path: "/api/demo/hop/redeem",
  summary: "Trade a hop token for the access cookie on the site it was issued for",
  security: [{ apiKey: [] }],
  request: { body: json(DemoHopRedeemBody) },
  responses: {
    204: { description: "Access cookie set" },
    400: problemResponse("Invalid input"),
    401: problemResponse("Used, expired or wrong-site token"),
    404: problemResponse("Demo Mode is off"),
  },
});

const PersonaSite = z.enum(["club", "admin"]);

export const DemoPersonasQuery = z.strictObject({ site: PersonaSite }).openapi("DemoPersonasQuery");

const StaffPersona = z.strictObject({
  kind: z.literal("staff"),
  id: z.uuid(),
  name: z.string(),
  role: z.enum(STAFF_ROLES),
  branch: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  story: z.string(),
  identifier: z.string(),
  password: z.string(),
});

const CustomerPersona = z.strictObject({
  kind: z.literal("customer"),
  id: z.uuid(),
  name: z.string(),
  phone: Phone,
  language: z.enum(LANGUAGES),
  story: z.string(),
  // off while the Customer doesn't exist yet
  enabled: z.boolean(),
});

export const DemoPersonas = z
  .strictObject({ personas: z.array(z.discriminatedUnion("kind", [StaffPersona, CustomerPersona])) })
  .openapi("DemoPersonas");

export const demoPersonasRoute = createRoute({
  method: "get",
  path: "/api/demo/personas",
  summary: "The persona cards for a sign-in page. Staff cards carry the demo password.",
  security: [{ apiKey: [] }],
  request: { query: DemoPersonasQuery },
  responses: { 200: ok("Cards", DemoPersonas), 400: problemResponse("Invalid input"), 403: gated, 404: gated },
});

export const DemoPersonaParams = z.strictObject({ id: z.uuid() }).openapi("DemoPersonaParams");
export const DemoLatestCode = z.strictObject({ code: z.string().regex(/^\d{6}$/) }).openapi("DemoLatestCode");

export const demoLatestCodeRoute = createRoute({
  method: "get",
  path: "/api/demo/personas/{id}/latest-code",
  summary: "The code in the newest Dev Inbox SMS to a Customer persona's phone",
  security: [{ apiKey: [] }],
  request: { params: DemoPersonaParams },
  responses: {
    200: ok("The code", DemoLatestCode),
    400: problemResponse("Invalid input"),
    403: gated,
    404: problemResponse("Not a Customer persona, no code sent yet, or Demo Mode is off"),
  },
});

export const DemoClockBody = z
  .union([
    z.strictObject({ advance: z.enum(["1d", "7d", "1M"]) }),
    z.strictObject({ setTo: z.iso.datetime({ offset: true }) }),
  ])
  .openapi("DemoClockBody");
export const DemoClock = z.strictObject({ now: z.iso.datetime({ offset: true }) }).openapi("DemoClock");

export const demoClockReadRoute = createRoute({
  method: "get",
  path: "/api/demo/clock",
  summary: "The Demo Clock's current time, for the Demo Panel",
  security: [{ apiKey: [] }],
  responses: { 200: ok("The Demo Clock time", DemoClock), 403: gated, 404: gated },
});

export const demoClockRoute = createRoute({
  method: "post",
  path: "/api/demo/clock",
  summary: "Move the Demo Clock forward, then run the due jobs. Never into the past.",
  security: [{ apiKey: [] }],
  request: { body: json(DemoClockBody) },
  responses: {
    200: ok("The new Demo Clock time", DemoClock),
    400: problemResponse("Invalid input, or a time in the past"),
    403: gated,
    404: gated,
  },
});

export const DevInboxQuery = z
  .strictObject({
    customerId: z.uuid().optional(),
    // any Customer's, or a number that isn't a Customer yet
    phone: Phone.optional(),
    channel: z.enum(MESSAGE_CHANNELS).optional(),
    cursor: z.string().max(200).optional(),
  })
  .openapi("DevInboxQuery");

export const DevInboxMessage = z
  .strictObject({
    id: z.uuid(),
    channel: z.enum(MESSAGE_CHANNELS),
    toCustomerId: z.uuid().nullable(),
    toLoginId: z.uuid().nullable(),
    toAddress: z.string(),
    language: z.enum(LANGUAGES),
    event: z.string(),
    body: z.string(),
    sentAt: z.iso.datetime({ offset: true }),
  })
  .openapi("DevInboxMessage");

export const DevInboxPage = z
  .strictObject({ messages: z.array(DevInboxMessage), nextCursor: z.string().nullable() })
  .openapi("DevInboxPage");

export const devInboxRoute = createRoute({
  method: "get",
  path: "/api/demo/dev-inbox",
  summary: "Every mock WhatsApp, SMS and email, newest first",
  security: [{ apiKey: [] }],
  request: { query: DevInboxQuery },
  responses: {
    200: ok("A page of messages", DevInboxPage),
    400: problemResponse("Invalid input"),
    403: gated,
    404: gated,
  },
});

export const DemoResetBody = z.strictObject({ confirm: z.literal("RESET") }).openapi("DemoResetBody");

export const SeedCheck = z
  .strictObject({ name: z.string(), status: z.enum(["passed", "not-built-yet"]) })
  .openapi("SeedCheck");
export const DemoResetResult = z
  .strictObject({ now: z.iso.datetime({ offset: true }), checks: z.array(SeedCheck) })
  .openapi("DemoResetResult");

export const demoResetRoute = createRoute({
  method: "post",
  path: "/api/demo/reset",
  summary: "Rebuild the demo story from the seed and set the clock to Sat 12 Dec 2026, 08:00 MYT",
  security: [{ apiKey: [] }],
  request: { body: json(DemoResetBody) },
  responses: {
    200: ok("Reset, with the seed checks", DemoResetResult),
    400: problemResponse("Invalid input"),
    403: gated,
    404: gated,
    429: problemResponse("One reset per 30 seconds"),
    500: problemResponse("A seed check failed; `check` names it and nothing changed"),
  },
});
