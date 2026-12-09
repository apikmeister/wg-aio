import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import {
  adminForgotRoute,
  adminResetRoute,
  clubForgotRoute,
  clubResetRoute,
  clubVerifyEmailRoute,
  inviteAcceptRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import { isUniqueViolation } from "../db/errors.js";
import { authToken, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import { byEmail } from "./email-links.js";
import type { AuthKit } from "./kit.js";
import type { Check, Rule } from "./limits.js";
import { byIdentifier } from "./logins.js";
import { hashPassword, passwordProblem } from "./password.js";
import { sendResetLink } from "./reset-links.js";
import { mayUseSite, revokeSessions } from "./sessions.js";
import type { SessionSite } from "./sessions.js";
import { spendInvites } from "./staff.js";
import { sha256 } from "./tokens.js";

const FORGOT_ID: Rule = { limit: 3, windowMs: HOUR };
const FORGOT_IP: Rule = { limit: 20, windowMs: HOUR };
// forgot-password answers never come back faster than this, found or not
const FORGOT_FLOOR_MS = 250;

export const OPEN_RECOVERY_PATHS = [
  "/api/club/auth/forgot",
  "/api/club/auth/reset",
  "/api/admin/auth/forgot",
  "/api/admin/auth/reset",
  "/api/admin/auth/invite/accept",
  "/api/club/auth/verify-email",
];

type Ctx = Context<AppEnv>;
type TokenKind = (typeof authToken.$inferSelect)["kind"];

export function recoveryRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, outbox, limiter, bucket, auditCtx, config } = kit;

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
      if (!eligible) return;
      const channel = identifier.includes("@") ? "email" : "whatsapp";
      await sendResetLink({ db, outbox }, row, { channel, site, origin: config.origins[site] }, now);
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
      .returning({ loginId: authToken.loginId, email: authToken.email });
    return row?.loginId ? { loginId: row.loginId, email: row.email } : undefined;
  }

  async function setPasswordFromToken(c: Ctx, kind: TokenKind, body: { token: string; password: string }) {
    const weak = passwordProblem(body.password);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "password", message: weak }] });
    const now = clock.realNow();
    const loginId = (await spendToken(body.token, kind, now))?.loginId;
    if (!loginId) return problem(c, 400, "invalid-token");

    const passwordHash = await hashPassword(body.password);
    const revoked = await db.transaction(async (tx) => {
      await tx.update(login).set({ passwordHash }).where(eq(login.id, loginId));
      // a password chosen from any link takes up the invite, so an old invite link can't overwrite it
      await spendInvites(tx, loginId, now);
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

  // the link proves the address; it lands only if no other Login has taken it since
  app.openapi(clubVerifyEmailRoute, async (c) => {
    const now = clock.realNow();
    const spent = await spendToken(c.req.valid("json").token, "email_verify", now);
    if (!spent?.email) return problem(c, 400, "invalid-token");
    const { loginId, email } = spent;
    const verified = await db
      .transaction(async (tx) => {
        const [row] = await tx.select().from(login).where(eq(login.id, loginId)).for("update");
        if (!row || row.disabledAt) return false;
        const [other] = await tx
          .select({ id: login.id })
          .from(login)
          .where(and(byEmail(email), ne(login.id, loginId)));
        if (other) return false;
        await tx.update(login).set({ email, emailVerifiedAt: now }).where(eq(login.id, loginId));
        // the address it replaces hears of it, without learning the new one
        if (row.email && row.email.toLowerCase() !== email.toLowerCase()) {
          await outbox.send(
            {
              channel: "email",
              toAddress: row.email,
              toLoginId: row.id,
              toCustomerId: row.customerId,
              language: row.uiLanguage,
              event: "auth.email_changed",
              body: render("emailChanged", row.uiLanguage, {}),
            },
            tx,
          );
        }
        await audit.write(
          {
            action: "auth.email_verified",
            actorLoginId: loginId,
            customerId: row.customerId,
            targetType: "login",
            targetId: loginId,
          },
          auditCtx(c),
          tx,
        );
        return true;
      })
      .catch((e: unknown) => {
        if (isUniqueViolation(e)) return false;
        throw e;
      });
    return verified ? c.body(null, 204) : problem(c, 400, "invalid-token");
  });
}
