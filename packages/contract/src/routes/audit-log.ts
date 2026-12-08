import { createRoute, z } from "@hono/zod-openapi";
import { problemResponse } from "../problem.js";
import { Myt } from "../shared.js";
import { Translated } from "./public.js";

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });
const Named = z.strictObject({ id: z.uuid(), name: z.string().nullable() });
const Snapshot = z
  .record(z.string(), z.unknown())
  .nullable()
  .openapi({ description: "Never secrets or full phone numbers" });

export const AuditEntryView = z
  .strictObject({
    id: z.number().int(),
    action: z.string().openapi({ example: "points.adjust" }),
    actor: Named.nullable().openapi({ description: "Null for the system" }),
    approver: Named.nullable(),
    branch: z.strictObject({ id: z.uuid(), name: Translated }).nullable(),
    customer: Named.nullable().openapi({ description: "Who the action concerned" }),
    target: z.strictObject({ type: z.string(), id: z.uuid().nullable() }).nullable(),
    before: Snapshot,
    after: Snapshot,
    reason: z.string().nullable(),
    realAt: Myt.openapi({ description: "When it really happened" }),
    demoAt: Myt.openapi({ description: "The Demo Clock's time then; the same as realAt outside Demo Mode" }),
  })
  .openapi("AuditEntryView");

export const AuditQuery = z
  .strictObject({
    from: z.iso.date().optional().openapi({ description: "First MYT day, on the Demo Clock" }),
    to: z.iso.date().optional().openapi({ description: "Last MYT day, on the Demo Clock" }),
    actorId: z.uuid().optional().openapi({ description: "The person who acted" }),
    customerId: z.uuid().optional(),
    action: z
      .string()
      .regex(/^[a-z_]+(\.[a-z_]+)*$/)
      .max(100)
      .optional(),
    branchId: z
      .uuid()
      .optional()
      .openapi({ description: "The Owner may pick a Branch; a Branch Manager only their own" }),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Defaults to 50" }),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: "from is after to", path: ["to"] })
  .openapi("AuditQuery");

export const AuditPage = z
  .strictObject({ entries: z.array(AuditEntryView), nextCursor: z.string().nullable() })
  .openapi("AuditPage");

export const auditLogRoute = createRoute({
  method: "get",
  path: "/api/admin/audit",
  summary:
    "The audit log, newest first on the Demo Clock, a page at a time. The Owner sees all of it, a Branch Manager only their own Branch's entries.",
  security: [{ apiKey: [] }],
  request: { query: AuditQuery },
  responses: {
    200: { description: "A page of entries", ...json(AuditPage) },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not the admin site, a role without the audit log, or another Branch"),
  },
});
