import { createRoute, z } from "@hono/zod-openapi";
import { problemResponse } from "../problem.js";
import { Translated } from "./public.js";

export const AdminBranch = z
  .strictObject({ id: z.uuid(), code: z.string(), name: Translated, doesFilm: z.boolean() })
  .openapi("AdminBranch");

export const AdminBranches = z.strictObject({ branches: z.array(AdminBranch) }).openapi("AdminBranches");

export const AdminBranchesQuery = z.strictObject({}).openapi("AdminBranchesQuery");

export const adminBranchesRoute = createRoute({
  method: "get",
  path: "/api/admin/branches",
  summary: "The Branches the actor works across: every Branch for the Owner and Sales, their own for Branch staff",
  security: [{ apiKey: [] }],
  request: { query: AdminBranchesQuery },
  responses: {
    200: { description: "Branches", content: { "application/json": { schema: AdminBranches } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    403: problemResponse("Not Staff"),
  },
});

export const ClubBranch = AdminBranch.extend({
  appointmentRecommended: z.boolean(),
  // for Call and WhatsApp, in E.164
  phone: z.string(),
  whatsapp: z.string(),
}).openapi("ClubBranch");

export const ClubBranches = z.strictObject({ branches: z.array(ClubBranch) }).openapi("ClubBranches");

export const clubBranchesRoute = createRoute({
  method: "get",
  path: "/api/club/branches",
  summary: "Every Branch a Member can book at",
  security: [{ apiKey: [] }],
  request: { query: z.strictObject({}) },
  responses: {
    200: { description: "Branches", content: { "application/json": { schema: ClubBranches } } },
    400: problemResponse("Invalid input"),
    401: problemResponse("Not signed in"),
    404: problemResponse("Not a Member"),
  },
});
