import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  staffBranchRoute,
  staffDeactivateRoute,
  staffPasswordResetRoute,
  staffInviteRoute,
  staffListRoute,
  staffRoleRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import { problem } from "../http/problem.js";
import { maskPhone } from "../phone.js";
import type { AuthKit } from "./kit.js";
import type { LoginRow } from "./logins.js";
import { createStaffService } from "./staff.js";
import type { Refusal } from "./staff.js";

type Ctx = Context<AppEnv>;

const member = (row: LoginRow) => ({
  id: row.id,
  displayName: row.staffDisplayName ?? "",
  role: row.staffRole!,
  branchId: row.staffBranchId,
  email: row.email,
  phone: row.phone && maskPhone(row.phone),
  // nobody has set a password from the invite yet
  status: row.passwordHash ? ("active" as const) : ("invited" as const),
});

const unknownBranch = (c: Ctx) =>
  problem(c, 400, "validation", { errors: [{ path: "branchId", message: "Unknown Branch" }] });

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

  // admin sessions always carry an actor; the check keeps the types honest
  const acting = (c: Ctx) => {
    const { actor, reauthAt } = c.get("auth");
    return actor ? { actor, reauthAt, clientIp: c.get("clientIp") } : undefined;
  };

  app.openapi(staffListRoute, async (c) => {
    const by = acting(c);
    const r = by ? await staff.list(by.actor) : undefined;
    if (!r?.ok) return problem(c, 403, "forbidden");
    return c.json({ staff: r.staff.map(member) }, 200);
  });

  app.openapi(staffInviteRoute, async (c) => {
    const by = acting(c);
    if (!by) return problem(c, 403, "forbidden");
    const { email, phone, ...rest } = c.req.valid("json");
    const r = await staff.invite(by, { ...rest, ...(email ? { email } : {}), ...(phone ? { phone } : {}) });
    if (r.ok) return c.json({ id: r.loginId }, 201);
    if (r.reason === "unknown-branch") return unknownBranch(c);
    if (r.reason === "already-staff" || r.reason === "conflict") return problem(c, 409, r.reason);
    return problem(c, 403, "forbidden");
  });

  app.openapi(staffRoleRoute, async (c) => {
    const by = acting(c);
    if (!by) return problem(c, 403, "forbidden");
    const r = await staff.changeRole(by, c.req.valid("param").id, c.req.valid("json"));
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffBranchRoute, async (c) => {
    const by = acting(c);
    if (!by) return problem(c, 403, "forbidden");
    const r = await staff.changeBranch(by, c.req.valid("param").id, c.req.valid("json").branchId);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffDeactivateRoute, async (c) => {
    const by = acting(c);
    if (!by) return problem(c, 403, "forbidden");
    const r = await staff.deactivate(by, c.req.valid("param").id);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });

  app.openapi(staffPasswordResetRoute, async (c) => {
    const by = acting(c);
    if (!by) return problem(c, 403, "forbidden");
    const r = await staff.forcePasswordReset(by, c.req.valid("param").id);
    return r.ok ? c.body(null, 204) : refused(c, r);
  });
}
