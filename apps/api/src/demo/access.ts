import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { and, eq, gt, isNull } from "drizzle-orm";
import { demoAccessCheckRoute, demoEnterRoute, demoHopRedeemRoute, demoHopRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import type { AuthKit } from "../auth/kit.js";
import type { Check, Rule } from "../auth/limits.js";
import { keyed, newToken, sha256 } from "../auth/tokens.js";
import type { Config, DemoConfig, Site } from "../config.js";
import type { Db } from "../db/client.js";
import { accessToken, authToken } from "../db/schema/index.js";
import { keyMatches } from "../http/keys.js";
import { problem } from "../http/problem.js";
import { DAY, HOUR, MINUTE } from "../time.js";

export const ACCESS_COOKIE = "__Host-wg_access";
const ACCESS_TTL = 30 * DAY;
const HOP_TTL = MINUTE;
const ENTER_IP: Rule = { limit: 10, windowMs: HOUR, lockout: true };

// the only demo calls a visitor makes before having the cookie
const OPEN_PATHS = new Set(["/api/demo/enter", "/api/demo/hop/redeem"]);

// a new Access Code gives a new hash, which no stored token carries
const codeHash = (config: Config, demo: DemoConfig) =>
  keyed(config.authSecret, `demo-access:${demo.accessCode}`).toString("hex");
// the hash includes the target site, so a token is useless anywhere else
const hopHash = (site: Site, token: string) => sha256(`hop:${site}:${token}`);

export function accessGate(config: Config, db: Db, realNow: () => Date): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.path.startsWith("/api/internal/") || OPEN_PATHS.has(c.req.path)) return next();
    const token = getCookie(c, ACCESS_COOKIE);
    const demo = config.demo;
    if (!token || !demo) return problem(c, 403, "forbidden");
    const [row] = await db
      .select({ site: accessToken.site })
      .from(accessToken)
      .where(
        and(
          eq(accessToken.tokenHash, sha256(token)),
          eq(accessToken.site, c.get("site")),
          eq(accessToken.accessCodeHash, codeHash(config, demo)),
          gt(accessToken.expiresAt, realNow()),
        ),
      );
    if (!row) return problem(c, 403, "forbidden");
    return next();
  };
}

export function accessRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit, demo: DemoConfig | undefined) {
  const { db, clock, limiter, bucket, config } = kit;

  async function grantAccess(c: Context<AppEnv>, now: Date, demo: DemoConfig) {
    const token = newToken();
    await db.insert(accessToken).values({
      tokenHash: sha256(token),
      site: c.get("site"),
      accessCodeHash: codeHash(config, demo),
      expiresAt: new Date(now.getTime() + ACCESS_TTL),
    });
    setCookie(c, ACCESS_COOKIE, token, {
      path: "/",
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      maxAge: ACCESS_TTL / 1000,
    });
  }

  app.openapi(demoEnterRoute, async (c) => {
    const { code } = c.req.valid("json");
    if (!demo) return problem(c, 404, "not-found");
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const check: Check = [ip && bucket("demo:enter:ip", ip), ENTER_IP];
    const wait = await limiter.waitFor([check], now);
    if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });
    if (!keyMatches(code, { current: demo.accessCode })) {
      await limiter.hitAll([check], now);
      return problem(c, 401, "unauthorized");
    }
    await grantAccess(c, now, demo);
    return c.body(null, 204);
  });

  // the gate in front has already said yes
  app.openapi(demoAccessCheckRoute, (c) => c.body(null, 204));

  app.openapi(demoHopRoute, async (c) => {
    const { site } = c.req.valid("json");
    const token = newToken();
    await db.insert(authToken).values({
      tokenHash: hopHash(site, token),
      kind: "site_hop",
      expiresAt: new Date(clock.realNow().getTime() + HOP_TTL),
    });
    return c.json({ token, expiresInSeconds: HOP_TTL / 1000 }, 200);
  });

  app.openapi(demoHopRedeemRoute, async (c) => {
    const { token } = c.req.valid("json");
    if (!demo) return problem(c, 404, "not-found");
    const now = clock.realNow();
    const [used] = await db
      .update(authToken)
      .set({ consumedAt: now })
      .where(
        and(
          eq(authToken.tokenHash, hopHash(c.get("site"), token)),
          eq(authToken.kind, "site_hop"),
          isNull(authToken.consumedAt),
          gt(authToken.expiresAt, now),
        ),
      )
      .returning({ kind: authToken.kind });
    if (!used) return problem(c, 401, "invalid-token");
    await grantAccess(c, now, demo);
    return c.body(null, 204);
  });
}
