import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import {
  staffBranchRoute,
  staffDeactivateRoute,
  staffPasswordResetRoute,
  staffInviteRoute,
  staffListRoute,
  staffReadRoute,
  staffRoleRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import { problem } from "../http/problem.js";
import { maskPhone } from "../phone.js";
import type { AuthKit } from "./kit.js";
import { createStaffService } from "./staff.js";
import type { ActingStaff, Described, Refusal } from "./staff.js";

type Ctx = Context<AppEnv>;

const member = (row: Described) => ({
  id: row.id,
  displayName: row.staffDisplayName ?? "",
  role: row.staffRole!,
  branchId: row.staffBranchId,
  email: row.email,
  phone: row.phone && maskPhone(row.phone),
  status: row.invited ? ("invited" as const) : ("active" as const),
  actions: row.actions,
});

const unknownBranch = (c: Ctx) =>
  problem(c, 400, "unknown-branch", { errors: [{ path: "branchId", message: "Unknown Branch" }] });

function refused(c: Ctx, { reason }: Refusal) {
  switch (reason) {
    case "unknown-branch":
      return unknownBranch(c);
    case "no-branch":
      return problem(c, 400, "validation", { errors: [{ path: "branchId", message: "This role has no Branch" }] });
    case "not-found":
      return problem(c, 404, "not-found");
    case "already-staff":
    case "conflict":
      return problem(c, 409, reason);
    default:
      return problem(c, 403, reason);
  }
}

export function staffRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const staff = createStaffService({ ...kit, adminOrigin: kit.config.origins.admin });

  // admin sessions always carry an actor, but nothing here runs without one
  const staffOnly: MiddlewareHandler<AppEnv> = async (c, next) =>
    c.get("auth").actor ? next() : problem(c, 403, "forbidden");
  app.use("/api/admin/staff/*", staffOnly);

  const acting = (c: Ctx): ActingStaff => {
    const { actor, reauthAt } = c.get("auth");
    return { actor: actor!, reauthAt, ...kit.auditCtx(c) };
  };

  app.openapi(staffListRoute, async (c) => {
    const r = await staff.list(acting(c).actor);
    return r.ok
      ? c.json({ staff: r.staff.map(member), assignableRoles: r.assignableRoles }, 200)
      : problem(c, 403, "forbidden");
  });

  app.openapi(staffReadRoute, async (c) => {
    const r = await staff.read(acting(c).actor, c.req.valid("param").id);
    if (r.ok) return c.json({ member: member(r.member), assignableRoles: r.assignableRoles }, 200);
    return r.reason === "not-found" ? problem(c, 404, "not-found") : problem(c, 403, "forbidden");
  });

  app.openapi(staffInviteRoute, async (c) => {
    const { email, phone, ...rest } = c.req.valid("json");
    const r = await staff.invite(acting(c), { ...rest, ...(email ? { email } : {}), ...(phone ? { phone } : {}) });
    if (r.ok) return c.json({ id: r.loginId }, 201);
    // refused() can also answer 404, which this route doesn't have
    if (r.reason === "unknown-branch") return unknownBranch(c);
    if (r.reason === "already-staff" || r.reason === "conflict") return problem(c, 409, r.reason);
    return problem(c, 403, "forbidden");
  });

  app.openapi(staffRoleRoute, async (c) => {
    const r = await staff.changeRole(acting(c), c.req.valid("param").id, c.req.valid("json"));
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffBranchRoute, async (c) => {
    const r = await staff.changeBranch(acting(c), c.req.valid("param").id, c.req.valid("json").branchId);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffDeactivateRoute, async (c) => {
    const r = await staff.deactivate(acting(c), c.req.valid("param").id);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffPasswordResetRoute, async (c) => {
    const r = await staff.forcePasswordReset(acting(c), c.req.valid("param").id);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });
}
