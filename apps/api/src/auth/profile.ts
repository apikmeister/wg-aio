import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { staffPasswordRoute, staffPreferencesRoute, staffProfileRoute, staffSessionRevokeRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import { problem } from "../http/problem.js";
import type { AuthKit } from "./kit.js";
import { meFor } from "./logins.js";
import { endOwnSession, ownSessions, saveOwnPassword } from "./own-login.js";
import { can, holdsPermission } from "./permissions.js";
import type { Permission } from "./permissions.js";
import { savePreferences } from "./preferences.js";

// reading one's own Profile as well as changing it
const OWN_PROFILE = "staffProfile.edit" satisfies Permission;

type Ctx = Context<AppEnv>;

// the signed-in Staff member acting on their own Login, and nobody else's
export function profileRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const signedIn = (c: Ctx) => {
    const auth = c.get("auth");
    return auth.actor && can(auth.actor, OWN_PROFILE, {}).ok ? { auth, actor: auth.actor } : undefined;
  };

  app.openapi(staffProfileRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    return c.json(
      {
        me: meFor(auth.login, "admin"),
        managerPin: holdsPermission(actor, "managerPin.set") ? { set: auth.login.pinHash !== null } : null,
        sessions: await ownSessions(kit, c),
      },
      200,
    );
  });

  app.openapi(staffSessionRevokeRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    return endOwnSession(kit, c, c.req.valid("param").id, { branchId: me.actor.branchId });
  });

  app.openapi(staffPasswordRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    return saveOwnPassword(kit, c, c.req.valid("json"), { branchId: me.actor.branchId });
  });

  app.openapi(staffPreferencesRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    const row = await savePreferences(kit, c, auth.login, c.req.valid("json"), { branchId: actor.branchId });
    return c.json(meFor(row, "admin"), 200);
  });
}
