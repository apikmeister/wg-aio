import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, TIERS } from "../enums.js";
import { problemResponse } from "../problem.js";
import { jsonBody } from "../request.js";
import { adminRefusals } from "../shared.js";
import { Phone } from "./auth.js";

export const NewCustomerBody = z
  .strictObject({
    phone: Phone,
    name: z.string().trim().min(1).max(100),
    // what WhatsApp messages to them are written in
    messageLanguage: z.enum(LANGUAGES),
  })
  .openapi("NewCustomerBody");

export const CreatedCustomer = z
  .strictObject({
    id: z.uuid(),
    name: z.string(),
    phone: z.string(),
    messageLanguage: z.enum(LANGUAGES),
    tier: z.enum(TIERS),
  })
  .openapi("CreatedCustomer");

export const customerCreateRoute = createRoute({
  method: "post",
  path: "/api/admin/customers",
  summary: "Create a Customer for a phone nobody has yet. They start on Silver with their own Referral code.",
  security: [{ apiKey: [] }],
  request: { body: jsonBody(NewCustomerBody) },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: CreatedCustomer } } },
    ...adminRefusals("Not found"),
    409: problemResponse("A Customer already has this phone"),
  },
});
