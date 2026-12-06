import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import {
  adminForgotRoute,
  adminMeRoute,
  adminReauthRoute,
  adminResetRoute,
  adminSignInRoute,
  adminSignOutEverywhereRoute,
  adminSignOutRoute,
  clubForgotRoute,
  clubMeRoute,
  clubOtpRoute,
  clubReauthRoute,
  clubResetRoute,
  clubSignInRoute,
  clubSignOutEverywhereRoute,
  clubSignOutRoute,
  clubVerifyRoute,
  inviteAcceptRoute,
  setPinRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { authToken, customer, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { render } from "../messages/templates.js";
import { createLimiter } from "./limits.js";
import type { Rule } from "./limits.js";
import { createOtpStore } from "./otp.js";
import { burnPasswordCheck, hashPassword, passwordProblem, verifyPassword } from "./password.js";
import {
  clearSessionCookie,
  createSession,
  findSession,
  markReauth,
  mayUseSite,
  readSessionCookie,
  recentlyReauthed,
  revokeSessions,
  setSessionCookie,
} from "./sessions.js";
import type { SessionSite } from "./sessions.js";
import { keyed, newOtpCode, newReferralCode, newToken, sha256 } from "./tokens.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const SIGN_IN_ID: Rule = { limit: 5, windowMs: 15 * MINUTE, lockout: true };
const SIGN_IN_IP: Rule = { limit: 20, windowMs: 15 * MINUTE, lockout: true };
const REAUTH: Rule = { limit: 5, windowMs: 15 * MINUTE, lockout: true };
const OTP_RESEND: Rule = { limit: 1, windowMs: MINUTE };
const OTP_PHONE: Rule = { limit: 5, windowMs: HOUR };
const OTP_IP: Rule = { limit: 20, windowMs: HOUR };
const FORGOT_ID: Rule = { limit: 3, windowMs: HOUR };
const FORGOT_IP: Rule = { limit: 20, windowMs: HOUR };

export const RESET_TTL_MS = HOUR;
// forgot-password answers never come back faster than this, found or not
const FORGOT_FLOOR_MS = 250;

// the paths a visitor reaches without a session
const OPEN_PATHS = new Set([
  "/api/club/auth/otp",
  "/api/club/auth/verify",
  "/api/club/auth/sign-in",
  "/api/club/auth/forgot",
  "/api/club/auth/reset",
  "/api/admin/auth/sign-in",
  "/api/admin/auth/forgot",
  "/api/admin/auth/reset",
  "/api/admin/auth/invite/accept",
]);

type LoginRow = typeof login.$inferSelect;
type Ctx = Context<AppEnv>;

const STAFF_ROLES_WITH_PIN = new Set(["owner", "branch_manager"]);

export function authRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit, outbox } = deps;
  const limiter = createLimiter(db);
  const otp = createOtpStore(db, config.ipHashSalt);
  const bucket = (name: string, value: string) => `${name}:${keyed(config.ipHashSalt, value).toString("hex")}`;
  const ipHash = (c: Ctx) => {
    const ip = c.get("clientIp");
    return ip ? keyed(config.ipHashSalt, ip).toString("hex") : null;
  };
  const ctx = (c: Ctx) => ({ clientIp: c.get("clientIp") });

  async function closed(rules: [string | undefined, Rule][], now: Date) {
    for (const [key, rule] of rules) {
      if (!key) continue;
      const wait = await limiter.blockedFor(key, rule, now);
      if (wait > 0) return wait;
    }
    return 0;
  }

  const me = (row: LoginRow, site: SessionSite) => ({
    id: row.id,
    site,
    customerId: row.customerId,
    staff:
      site === "admin" && row.staffRole && row.staffActive
        ? { role: row.staffRole, branchId: row.staffBranchId, displayName: row.staffDisplayName ?? "" }
        : null,
    uiLanguage: row.uiLanguage,
    theme: row.theme,
  });

  async function startSession(c: Ctx, row: LoginRow, site: SessionSite, now: Date) {
    const token = await createSession(db, {
      loginId: row.id,
      site,
      now,
      ipHash: ipHash(c),
      userAgent: c.req.header("user-agent") ?? null,
    });
    setSessionCookie(c, token, site);
    await audit.write(
      {
        action: "auth.sign_in",
        actorLoginId: row.id,
        branchId: site === "admin" ? row.staffBranchId : null,
        after: { site },
      },
      ctx(c),
    );
    return me(row, site);
  }

  function requireSession(site: SessionSite): MiddlewareHandler<AppEnv> {
    return async (c, next) => {
      if (OPEN_PATHS.has(c.req.path)) return next();
      const token = readSessionCookie(c);
      const auth = token ? await findSession(db, token, site, clock.realNow()) : undefined;
      if (!auth) {
        if (token) clearSessionCookie(c);
        return problem(c, 401, "unauthorized");
      }
      c.set("auth", auth);
      await next();
    };
  }
  app.use("/api/club/*", requireSession("club"));
  app.use("/api/admin/*", requireSession("admin"));

  app.openapi(clubOtpRoute, async (c) => {
    const { phone } = c.req.valid("json");
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const resendKey = bucket("otp:resend", phone);
    const phoneKey = bucket("otp:phone", phone);
    const ipKey = ip && bucket("otp:ip", ip);

    const resend = await limiter.blockedFor(resendKey, OTP_RESEND, now);
    if (resend > 0) return problem(c, 429, "too-soon", { retryAfterSeconds: resend });
    const wait = await closed(
      [
        [phoneKey, OTP_PHONE],
        [ipKey, OTP_IP],
      ],
      now,
    );
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });

    await limiter.hit(resendKey, OTP_RESEND, now);
    await limiter.hit(phoneKey, OTP_PHONE, now);
    if (ipKey) await limiter.hit(ipKey, OTP_IP, now);

    // unknown phones get a code too: that's how sign-up works, and it gives nothing away
    const [known] = await db
      .select({ id: customer.id, language: customer.messageLanguage })
      .from(customer)
      .where(eq(customer.phone, phone));
    const code = newOtpCode();
    await otp.issue(phone, "sign_in", code, now);
    const language = known?.language ?? "en";
    await outbox.send({
      channel: "sms",
      toAddress: phone,
      toCustomerId: known?.id ?? null,
      language,
      event: "auth.otp",
      body: render("otp", language, { code }),
    });
    return c.json({ resendInSeconds: OTP_RESEND.windowMs / 1000 }, 202);
  });

  async function loginForPhone(phone: string, language: LoginRow["uiLanguage"] | undefined) {
    return db.transaction(async (tx) => {
      const [existing] = await tx.select().from(login).where(eq(login.phone, phone)).for("update");
      if (existing?.disabledAt) return undefined;
      if (existing?.customerId) return existing;

      let [owner] = await tx.select().from(customer).where(eq(customer.phone, phone)).for("update");
      if (owner?.mergedIntoId) return undefined;
      if (!owner) {
        [owner] = await tx
          .insert(customer)
          .values({
            phone,
            name: "",
            messageLanguage: language ?? "en",
            tier: "silver",
            referralCode: newReferralCode(),
          })
          .returning();
      }
      if (existing) {
        const [linked] = await tx
          .update(login)
          .set({ customerId: owner!.id })
          .where(eq(login.id, existing.id))
          .returning();
        return linked;
      }
      const [created] = await tx
        .insert(login)
        .values({ phone, customerId: owner!.id, uiLanguage: language ?? owner!.messageLanguage })
        .returning();
      return created;
    });
  }

  app.openapi(clubVerifyRoute, async (c) => {
    const { phone, code, language } = c.req.valid("json");
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const ipKey = ip && bucket("signin:ip", ip);

    const wait = await closed([[ipKey, SIGN_IN_IP]], now);
    if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });

    const result = await otp.check(phone, "sign_in", code, now);
    if (!result.ok) {
      if (ipKey) await limiter.hit(ipKey, SIGN_IN_IP, now);
      await audit.write({ action: "auth.sign_in_failed", after: { site: "club", method: "otp" } }, ctx(c));
      return problem(c, 401, "wrong-code", { attemptsLeft: result.attemptsLeft });
    }
    const row = await loginForPhone(phone, language);
    if (!row) {
      await audit.write({ action: "auth.sign_in_failed", after: { site: "club", method: "otp" } }, ctx(c));
      return problem(c, 401, "wrong-code", { attemptsLeft: 0 });
    }
    return c.json(await startSession(c, row, "club", now), 200);
  });

  async function passwordSignIn(c: Ctx, site: SessionSite, identifier: string, password: string) {
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const idKey = bucket("signin:id", identifier.toLowerCase());
    const ipKey = ip && bucket("signin:ip", ip);

    const wait = await closed(
      [
        [idKey, SIGN_IN_ID],
        [ipKey, SIGN_IN_IP],
      ],
      now,
    );
    if (wait > 0) return { locked: wait } as const;

    const byEmail = identifier.includes("@");
    const [row] = await db
      .select()
      .from(login)
      .where(byEmail ? sql`lower(${login.email}) = lower(${identifier})` : eq(login.phone, identifier));
    const usable =
      row && mayUseSite(row, site) && (site === "admin" || (byEmail && row.emailVerifiedAt !== null)) ? row : undefined;

    let ok = false;
    if (usable?.passwordHash) ok = await verifyPassword(usable.passwordHash, password);
    else await burnPasswordCheck(password);

    if (!ok || !usable) {
      const failures = await limiter.hit(idKey, SIGN_IN_ID, now);
      if (ipKey) await limiter.hit(ipKey, SIGN_IN_IP, now);
      await audit.write(
        { action: "auth.sign_in_failed", actorLoginId: row?.id ?? null, after: { site, method: "password" } },
        ctx(c),
      );
      if (failures === SIGN_IN_ID.limit) {
        await audit.write({ action: "auth.locked", actorLoginId: row?.id ?? null, after: { site } }, ctx(c));
      }
      return { failed: true } as const;
    }
    await limiter.clear(idKey);
    return { me: await startSession(c, usable, site, now) } as const;
  }

  app.openapi(clubSignInRoute, async (c) => {
    const { email, password } = c.req.valid("json");
    const r = await passwordSignIn(c, "club", email, password);
    if ("locked" in r) return problem(c, 429, "locked", { retryAfterSeconds: r.locked });
    if ("failed" in r) return problem(c, 401, "sign-in-failed");
    return c.json(r.me, 200);
  });

  app.openapi(adminSignInRoute, async (c) => {
    const { identifier, password } = c.req.valid("json");
    const r = await passwordSignIn(c, "admin", identifier, password);
    if ("locked" in r) return problem(c, 429, "locked", { retryAfterSeconds: r.locked });
    if ("failed" in r) return problem(c, 401, "sign-in-failed");
    return c.json(r.me, 200);
  });

  for (const [site, route] of [
    ["club", clubMeRoute],
    ["admin", adminMeRoute],
  ] as const) {
    app.openapi(route, (c) => c.json(me(c.get("auth").login, site), 200));
  }

  for (const route of [clubSignOutRoute, adminSignOutRoute]) {
    app.openapi(route, async (c) => {
      const auth = c.get("auth");
      await revokeSessions(db, auth.login.id, clock.realNow(), { onlyId: auth.sessionId });
      clearSessionCookie(c);
      await audit.write({ action: "auth.sign_out", actorLoginId: auth.login.id, after: { site: auth.site } }, ctx(c));
      return c.body(null, 204);
    });
  }

  for (const route of [clubSignOutEverywhereRoute, adminSignOutEverywhereRoute]) {
    app.openapi(route, async (c) => {
      const auth = c.get("auth");
      const count = await revokeSessions(db, auth.login.id, clock.realNow());
      clearSessionCookie(c);
      await audit.write(
        {
          action: "auth.sessions_revoked",
          actorLoginId: auth.login.id,
          after: { count, reason: "sign_out_everywhere" },
        },
        ctx(c),
      );
      return c.body(null, 204);
    });
  }

  for (const route of [clubReauthRoute, adminReauthRoute]) {
    app.openapi(route, async (c) => {
      const auth = c.get("auth");
      const { password } = c.req.valid("json");
      const now = clock.realNow();
      const key = bucket("reauth:login", auth.login.id);
      const wait = await limiter.blockedFor(key, REAUTH, now);
      if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });

      const ok = auth.login.passwordHash
        ? await verifyPassword(auth.login.passwordHash, password)
        : (await burnPasswordCheck(password), false);
      if (!ok) {
        await limiter.hit(key, REAUTH, now);
        await audit.write({ action: "auth.reauth_failed", actorLoginId: auth.login.id }, ctx(c));
        return problem(c, 401, "sign-in-failed");
      }
      await limiter.clear(key);
      await markReauth(db, auth.sessionId, now);
      return c.body(null, 204);
    });
  }

  async function sendReset(row: LoginRow, channel: "email" | "whatsapp", site: SessionSite, now: Date) {
    const token = newToken();
    await db.insert(authToken).values({
      tokenHash: sha256(token),
      kind: "password_reset",
      loginId: row.id,
      expiresAt: new Date(now.getTime() + RESET_TTL_MS),
    });
    const link = `${config.origins[site]}/${site === "club" ? "set-password" : "reset"}?t=${token}`;
    await outbox.send({
      channel,
      toAddress: channel === "email" ? row.email! : row.phone!,
      toLoginId: row.id,
      toCustomerId: row.customerId,
      language: row.uiLanguage,
      event: "auth.password_reset",
      body: render("passwordReset", row.uiLanguage, { link }),
    });
  }

  async function forgot(c: Ctx, site: SessionSite, identifier: string) {
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const idKey = bucket("forgot:id", identifier.toLowerCase());
    const ipKey = ip && bucket("forgot:ip", ip);
    const wait = await closed(
      [
        [idKey, FORGOT_ID],
        [ipKey, FORGOT_IP],
      ],
      now,
    );
    if (wait > 0) return wait;
    await limiter.hit(idKey, FORGOT_ID, now);
    if (ipKey) await limiter.hit(ipKey, FORGOT_IP, now);

    const byEmail = identifier.includes("@");
    const floor = new Promise((r) => setTimeout(r, FORGOT_FLOOR_MS));
    const work = (async () => {
      const [row] = await db
        .select()
        .from(login)
        .where(byEmail ? sql`lower(${login.email}) = lower(${identifier})` : eq(login.phone, identifier));
      const eligible = row && mayUseSite(row, site) && (site === "admin" || row.emailVerifiedAt !== null);
      if (eligible) await sendReset(row, byEmail ? "email" : "whatsapp", site, now);
    })();
    await Promise.all([floor, work]);
    return 0;
  }

  app.openapi(clubForgotRoute, async (c) => {
    const wait = await forgot(c, "club", c.req.valid("json").email);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    return c.body(null, 202);
  });

  app.openapi(adminForgotRoute, async (c) => {
    const wait = await forgot(c, "admin", c.req.valid("json").identifier);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    return c.body(null, 202);
  });

  // one use: the token is spent in the same statement that checks it
  async function spendToken(token: string, kind: "password_reset" | "staff_invite", now: Date) {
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

  async function setPasswordFromToken(
    c: Ctx,
    kind: "password_reset" | "staff_invite",
    { token, password }: { token: string; password: string },
  ) {
    const weak = passwordProblem(password);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "password", message: weak }] });
    const now = clock.realNow();
    const loginId = await spendToken(token, kind, now);
    if (!loginId) return problem(c, 400, "invalid-token");

    const passwordHash = await hashPassword(password);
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
      ctx(c),
    );
    return c.body(null, 204);
  }

  app.openapi(clubResetRoute, (c) => setPasswordFromToken(c, "password_reset", c.req.valid("json")));
  app.openapi(adminResetRoute, (c) => setPasswordFromToken(c, "password_reset", c.req.valid("json")));
  app.openapi(inviteAcceptRoute, (c) => setPasswordFromToken(c, "staff_invite", c.req.valid("json")));

  app.openapi(setPinRoute, async (c) => {
    const auth = c.get("auth");
    const { pin } = c.req.valid("json");
    const now = clock.realNow();
    if (!auth.login.staffRole || !STAFF_ROLES_WITH_PIN.has(auth.login.staffRole)) return problem(c, 403, "forbidden");
    if (!recentlyReauthed(auth.reauthAt, now)) return problem(c, 403, "reauth-required");

    await db
      .update(login)
      .set({ pinHash: await hashPassword(pin), pinFailedCount: 0, pinLockedUntil: null })
      .where(eq(login.id, auth.login.id));
    await audit.write(
      { action: "auth.pin_set", actorLoginId: auth.login.id, branchId: auth.login.staffBranchId },
      ctx(c),
    );
    return c.body(null, 204);
  });
}
