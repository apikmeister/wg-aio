import { createRoute, z } from "@hono/zod-openapi";
import { LANGUAGES, STAFF_ROLES } from "../enums.js";
import { problemResponse } from "../problem.js";
import { Email, Phone } from "./auth.js";

const BRANCH_ROLES: readonly string[] = ["branch_manager", "front_desk", "detailer"];
const StaffRole = z.enum(STAFF_ROLES);

// Branch Managers, Front Desk and Detailers belong to one Branch; the Owner and Sales to none
const placed = <T extends { role: string; branchId: string | null }>(p: T) =>
  BRANCH_ROLES.includes(p.role) === (p.branchId !== null);
const placementError = { message: "Branch roles need a Branch, the Owner and Sales have none", path: ["branchId"] };

export const StaffMember = z
  .strictObject({
    id: z.uuid(),
    displayName: z.string(),
    role: StaffRole,
    branchId: z.uuid().nullable(),
    email: z.string().nullable(),
    // always masked
    phone: z.string().nullable(),
    status: z.enum(["invited", "active"]),
  })
  .openapi("StaffMember");

export const StaffList = z.strictObject({ staff: z.array(StaffMember) }).openapi("StaffList");

export const StaffInviteBody = z
  .strictObject({
    role: StaffRole,
    branchId: z.uuid().nullable(),
    displayName: z.string().trim().min(1).max(80),
    email: Email.optional(),
    phone: Phone.optional(),
    language: z.enum(LANGUAGES),
  })
  .refine(placed, placementError)
  .refine((b) => b.email !== undefined || b.phone !== undefined, {
    message: "An email or a phone is needed",
    path: ["email"],
  })
  .openapi("StaffInviteBody");

export const StaffInvited = z.strictObject({ id: z.uuid() }).openapi("StaffInvited");

export const StaffRoleBody = z
  .strictObject({ role: StaffRole, branchId: z.uuid().nullable() })
  .refine(placed, placementError)
  .openapi("StaffRoleBody");

export const StaffBranchBody = z.strictObject({ branchId: z.uuid() }).openapi("StaffBranchBody");

const StaffParams = z.strictObject({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });

const json = <T extends z.ZodType>(schema: T) => ({ required: true, content: { "application/json": { schema } } });
const refused = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Outside the actor's scope"),
};

export const staffListRoute = createRoute({
  method: "get",
  path: "/api/admin/staff",
  summary: "The Staff the actor manages: everyone for the Owner, own Front Desk and Detailers for a Branch Manager",
  security: [{ apiKey: [] }],
  responses: {
    200: { description: "Staff", content: { "application/json": { schema: StaffList } } },
    ...refused,
  },
});

export const staffInviteRoute = createRoute({
  method: "post",
  path: "/api/admin/staff",
  summary: "Invite a Staff member. The link goes by email, or WhatsApp when there's no email.",
  security: [{ apiKey: [] }],
  request: { body: json(StaffInviteBody) },
  responses: {
    201: { description: "Invited", content: { "application/json": { schema: StaffInvited } } },
    400: problemResponse("Invalid input or an unknown Branch"),
    ...refused,
    409: problemResponse("Already Staff, or the email and phone belong to different people"),
  },
});

export const staffRoleRoute = createRoute({
  method: "put",
  path: "/api/admin/staff/{id}/role",
  summary: "Change a Staff role, after password re-entry. Ends every session the person has.",
  security: [{ apiKey: [] }],
  request: { params: StaffParams, body: json(StaffRoleBody) },
  responses: {
    204: { description: "Changed" },
    400: problemResponse("Invalid input or an unknown Branch"),
    ...refused,
    404: problemResponse("No such Staff member"),
    409: problemResponse("Changed by someone else meanwhile"),
  },
});

export const staffBranchRoute = createRoute({
  method: "put",
  path: "/api/admin/staff/{id}/branch",
  summary: "Move a Branch Manager, Front Desk or Detailer to another Branch",
  security: [{ apiKey: [] }],
  request: { params: StaffParams, body: json(StaffBranchBody) },
  responses: {
    204: { description: "Moved" },
    400: problemResponse("Invalid input, an unknown Branch, or a role without a Branch"),
    ...refused,
    404: problemResponse("No such Staff member"),
    409: problemResponse("Changed by someone else meanwhile"),
  },
});

export const staffDeactivateRoute = createRoute({
  method: "post",
  path: "/api/admin/staff/{id}/deactivate",
  summary: "Remove the Staff role and end Admin sessions. Member App access stays.",
  security: [{ apiKey: [] }],
  request: { params: StaffParams },
  responses: {
    204: { description: "Deactivated" },
    400: problemResponse("Invalid input"),
    ...refused,
    404: problemResponse("No such Staff member"),
    409: problemResponse("Changed by someone else meanwhile"),
  },
});

export const staffPasswordResetRoute = createRoute({
  method: "post",
  path: "/api/admin/staff/{id}/password-reset",
  summary: "Force a password reset: the old password stops working, every session ends, and a link is sent.",
  security: [{ apiKey: [] }],
  request: { params: StaffParams },
  responses: {
    204: { description: "Reset link sent" },
    400: problemResponse("Invalid input"),
    ...refused,
    404: problemResponse("No such Staff member"),
    409: problemResponse("Changed by someone else meanwhile"),
  },
});
