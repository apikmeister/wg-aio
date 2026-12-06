import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, gt, isNull } from "drizzle-orm";
import { adminForgotRoute, adminResetRoute, clubForgotRoute, clubResetRoute, inviteAcceptRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import type { Db } from "../db/client.js";
import { authToken, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import type { AuthKit } from "./kit.js";
import type { Check, Rule } from "./limits.js";
import { byIdentifier } from "./logins.js";
import type { LoginRow } from "./logins.js";
import { hashPassword, passwordProblem } from "./password.js";
import { mayUseSite, revokeSessions } from "./sessions.js";
import type { SessionSite } from "./sessions.js";
import { newToken, sha256 } from "./tokens.js";

const FORGOT_ID: Rule = { limit: 3, windowMs: HOUR };
const FORGOT_IP: Rule = { limit: 20, windowMs: HOUR };
const RESET_TTL_MS = HOUR;
// forgot-password answers never come back faster than this, found or not
const FORGOT_FLOOR_MS = 250;

export const OPEN_RECOVERY_PATHS = [
  "/api/club/auth/forgot",
  "/api/club/auth/reset",
  "/api/admin/auth/forgot",
  "/api/admin/auth/reset",
  "/api/admin/auth/invite/accept",
];

type Ctx = Context<AppEnv>;
type TokenKind = (typeof authToken.$inferSelect)["kind"];

export async function sendResetLink(
  deps: { db: Db; outbox: Outbox },
  row: LoginRow,
  to: { channel: "email" | "whatsapp"; site: SessionSite; origin: string },
  now: Date,
) {
  const token = newToken();
  await deps.db.insert(authToken).values({
    tokenHash: sha256(token),
    kind: "password_reset",
    loginId: row.id,
    expiresAt: new Date(now.getTime() + RESET_TTL_MS),
  });
  const link = `${to.origin}/${to.site === "club" ? "set-password" : "reset"}?t=${token}`;
  await deps.outbox.send({
    channel: to.channel,
    toAddress: to.channel === "email" ? row.email! : row.phone!,
    toLoginId: row.id,
    toCustomerId: row.customerId,
    language: row.uiLanguage,
    event: "auth.password_reset",
    body: render("passwordReset", row.uiLanguage, { link }),
  });
}

export function recoveryRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, outbox, limiter, bucket, auditCtx, config } = kit;

  const sendReset = (row: LoginRow, channel: "email" | "whatsapp", site: SessionSite, now: Date) =>
    sendResetLink({ db, outbox }, row, { channel, site, origin: config.origins[site] }, now);

  // seconds to wait when rate-limited, otherwise 0
  async function forgot(c: Ctx, site: SessionSite, identifier: string) {
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const checks: Check[] = [
      [bucket("forgot:id", identifier.toLowerCase()), FORGOT_ID],
      [ip && bucket("forgot:ip", ip), FORGOT_IP],
    ];
    const wait = await limiter.waitFor(checks, now);
    if (wait > 0) return wait;
    await limiter.hitAll(checks, now);

    const floor = new Promise((r) => setTimeout(r, FORGOT_FLOOR_MS));
    const work = (async () => {
      const [row] = await db.select().from(login).where(byIdentifier(identifier));
      const eligible = row && mayUseSite(row, site) && (site === "admin" || row.emailVerifiedAt !== null);
      if (eligible) await sendReset(row, identifier.includes("@") ? "email" : "whatsapp", site, now);
    })();
    await Promise.all([floor, work]);
    return 0;
  }

  const answerForgot = (c: Ctx, wait: number) =>
    wait > 0 ? problem(c, 429, "too-many-requests", { retryAfterSeconds: wait }) : c.body(null, 202);

  app.openapi(clubForgotRoute, async (c) => answerForgot(c, await forgot(c, "club", c.req.valid("json").email)));
  app.openapi(adminForgotRoute, async (c) => answerForgot(c, await forgot(c, "admin", c.req.valid("json").identifier)));

  // one use: the token is spent in the same statement that checks it
  async function spendToken(token: string, kind: TokenKind, now: Date) {
    const [row] = await db
      .update(authToken)
      .set({ consumedAt: now })
      .where(
        and(
          eq(authToken.tokenHash, sha256(token)),
          eq(authToken.kind, kind),
          isNull(authToken.consumedAt),
          gt(authToken.expiresAt, now),
        ),
      )
      .returning({ loginId: authToken.loginId });
    return row?.loginId ?? undefined;
  }

  async function setPasswordFromToken(c: Ctx, kind: TokenKind, body: { token: string; password: string }) {
    const weak = passwordProblem(body.password);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "password", message: weak }] });
    const now = clock.realNow();
    const loginId = await spendToken(body.token, kind, now);
    if (!loginId) return problem(c, 400, "invalid-token");

    const passwordHash = await hashPassword(body.password);
    const revoked = await db.transaction(async (tx) => {
      await tx.update(login).set({ passwordHash }).where(eq(login.id, loginId));
      return revokeSessions(tx, loginId, now);
    });
    await limiter.clear(bucket("reauth:login", loginId));
    await audit.write(
      {
        action: kind === "staff_invite" ? "auth.invite_accepted" : "auth.password_reset",
        actorLoginId: loginId,
        after: { sessionsRevoked: revoked },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  }

  app.openapi(clubResetRoute, (c) => setPasswordFromToken(c, "password_reset", c.req.valid("json")));
  app.openapi(adminResetRoute, (c) => setPasswordFromToken(c, "password_reset", c.req.valid("json")));
  app.openapi(inviteAcceptRoute, (c) => setPasswordFromToken(c, "staff_invite", c.req.valid("json")));
}
