import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context, MiddlewareHandler } from "hono";
import { eq } from "drizzle-orm";
import {
  adminMeRoute,
  adminReauthRoute,
  adminSignInRoute,
  adminSignOutEverywhereRoute,
  adminSignOutRoute,
  clubMeRoute,
  clubOtpRoute,
  clubSignInRoute,
  clubSignOutEverywhereRoute,
  clubSignOutRoute,
  clubVerifyRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { customer, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { render } from "../messages/templates.js";
import { HOUR, MINUTE } from "../time.js";
import { createAuthKit } from "./kit.js";
import { REAUTH } from "./limits.js";
import type { Check, Rule } from "./limits.js";
import { byIdentifier, loginForPhone, meFor } from "./logins.js";
import type { LoginRow } from "./logins.js";
import { createOtpStore } from "./otp.js";
import { burnPasswordCheck, verifyPassword } from "./password.js";
import { pinRoutes } from "./pin.js";
import { profileRoutes } from "./profile.js";
import { OPEN_RECOVERY_PATHS, recoveryRoutes } from "./recovery.js";
import {
  clearSessionCookie,
  createSession,
  findSession,
  markReauth,
  mayUseSite,
  readSessionCookie,
  revokeSessions,
  setSessionCookie,
} from "./sessions.js";
import type { SessionSite } from "./sessions.js";
import { staffRoutes } from "./staff-routes.js";
import { newOtpCode } from "./tokens.js";

const SIGN_IN_ID: Rule = { limit: 5, windowMs: 15 * MINUTE, lockout: true };
const SIGN_IN_IP: Rule = { limit: 20, windowMs: 15 * MINUTE, lockout: true };
const OTP_RESEND: Rule = { limit: 1, windowMs: MINUTE };
const OTP_PHONE: Rule = { limit: 5, windowMs: HOUR };
const OTP_IP: Rule = { limit: 20, windowMs: HOUR };

// the paths a visitor reaches without a session
const OPEN_PATHS = new Set([
  "/api/club/auth/otp",
  "/api/club/auth/verify",
  "/api/club/auth/sign-in",
  "/api/admin/auth/sign-in",
  ...OPEN_RECOVERY_PATHS,
]);

type Ctx = Context<AppEnv>;
type SignInResult = { locked: number } | { failed: true } | { me: ReturnType<typeof meFor> };

export function authRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const kit = createAuthKit(config, deps);
  const { db, clock, audit, outbox, limiter, bucket, auditCtx } = kit;
  const otp = createOtpStore(db, config.authSecret);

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
      // the browser's copy has to roll along with the server's
      if (site === "club" && !c.res.headers.has("set-cookie")) setSessionCookie(c, token!, "club");
    };
  }
  app.use("/api/club/*", requireSession("club"));
  app.use("/api/admin/*", requireSession("admin"));

  async function startSession(c: Ctx, row: LoginRow, site: SessionSite, now: Date) {
    const token = await createSession(db, {
      loginId: row.id,
      site,
      now,
      ipHash: kit.ipHash(c),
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
      auditCtx(c),
    );
    return meFor(row, site);
  }

  const signInChecks = (c: Ctx, identifier: string): Check[] => {
    const ip = c.get("clientIp");
    return [
      [bucket("signin:id", identifier.toLowerCase()), SIGN_IN_ID],
      [ip && bucket("signin:ip", ip), SIGN_IN_IP],
    ];
  };

  async function countFailure(c: Ctx, checks: Check[], site: SessionSite, loginId: string | null, now: Date) {
    const [idCount, ipCount] = await limiter.hitAll(checks, now);
    const entry = { actorLoginId: loginId };
    await audit.write({ ...entry, action: "auth.sign_in_failed", after: { site } }, auditCtx(c));
    if (idCount === SIGN_IN_ID.limit) {
      await audit.write({ ...entry, action: "auth.locked", after: { site, scope: "identifier" } }, auditCtx(c));
    }
    if (ipCount === SIGN_IN_IP.limit) {
      await audit.write({ ...entry, action: "auth.locked", after: { site, scope: "ip" } }, auditCtx(c));
    }
  }

  app.openapi(clubOtpRoute, async (c) => {
    const { phone } = c.req.valid("json");
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const resend: Check = [bucket("otp:resend", phone), OTP_RESEND];
    const quota: Check[] = [
      [bucket("otp:phone", phone), OTP_PHONE],
      [ip && bucket("otp:ip", ip), OTP_IP],
    ];

    const tooSoon = await limiter.waitFor([resend], now);
    if (tooSoon > 0) return problem(c, 429, "too-soon", { retryAfterSeconds: tooSoon });
    const wait = await limiter.waitFor(quota, now);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    await limiter.hitAll([resend, ...quota], now);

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

  app.openapi(clubVerifyRoute, async (c) => {
    const { phone, code, language } = c.req.valid("json");
    const now = clock.realNow();
    const checks = signInChecks(c, phone);

    const wait = await limiter.waitFor(checks, now);
    if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });

    const result = await otp.check(phone, "sign_in", code, now);
    const row = result.ok ? await loginForPhone(db, phone, language) : undefined;
    if (!row) {
      await countFailure(c, checks, "club", null, now);
      return problem(c, 401, "wrong-code", { attemptsLeft: result.ok ? 0 : result.attemptsLeft });
    }
    await limiter.clear(checks[0]![0]!);
    return c.json(await startSession(c, row, "club", now), 200);
  });

  async function passwordSignIn(c: Ctx, site: SessionSite, identifier: string, password: string) {
    const now = clock.realNow();
    const checks = signInChecks(c, identifier);
    const wait = await limiter.waitFor(checks, now);
    if (wait > 0) return { locked: wait };

    const [row] = await db.select().from(login).where(byIdentifier(identifier));
    // on club only a verified email signs in with a password
    const usable =
      row && mayUseSite(row, site) && (site === "admin" || (identifier.includes("@") && row.emailVerifiedAt !== null))
        ? row
        : undefined;

    let ok = false;
    if (usable?.passwordHash) ok = await verifyPassword(usable.passwordHash, password);
    else await burnPasswordCheck(password);

    if (!ok || !usable) {
      await countFailure(c, checks, site, row?.id ?? null, now);
      return { failed: true as const };
    }
    await limiter.clear(checks[0]![0]!);
    return { me: await startSession(c, usable, site, now) };
  }

  const answerSignIn = (c: Ctx, result: SignInResult) => {
    if ("locked" in result) return problem(c, 429, "locked", { retryAfterSeconds: result.locked });
    if ("failed" in result) return problem(c, 401, "sign-in-failed");
    return c.json(result.me, 200);
  };

  app.openapi(clubSignInRoute, async (c) => {
    const { email, password } = c.req.valid("json");
    return answerSignIn(c, await passwordSignIn(c, "club", email, password));
  });

  app.openapi(adminSignInRoute, async (c) => {
    const { identifier, password } = c.req.valid("json");
    return answerSignIn(c, await passwordSignIn(c, "admin", identifier, password));
  });

  app.openapi(clubMeRoute, (c) => c.json(meFor(c.get("auth").login, "club"), 200));
  app.openapi(adminMeRoute, (c) => c.json(meFor(c.get("auth").login, "admin"), 200));

  for (const route of [clubSignOutRoute, adminSignOutRoute]) {
    app.openapi(route, async (c) => {
      const auth = c.get("auth");
      await revokeSessions(db, auth.login.id, clock.realNow(), { onlyId: auth.sessionId });
      clearSessionCookie(c);
      await audit.write(
        { action: "auth.sign_out", actorLoginId: auth.login.id, after: { site: auth.site } },
        auditCtx(c),
      );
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
        auditCtx(c),
      );
      return c.body(null, 204);
    });
  }

  app.openapi(adminReauthRoute, async (c) => {
    const auth = c.get("auth");
    const { password } = c.req.valid("json");
    const now = clock.realNow();
    const check: Check = [bucket("reauth:login", auth.login.id), REAUTH];
    const wait = await limiter.waitFor([check], now);
    if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });

    const ok = auth.login.passwordHash
      ? await verifyPassword(auth.login.passwordHash, password)
      : (await burnPasswordCheck(password), false);
    if (!ok) {
      await limiter.hitAll([check], now);
      await audit.write({ action: "auth.reauth_failed", actorLoginId: auth.login.id }, auditCtx(c));
      return problem(c, 401, "sign-in-failed");
    }
    await limiter.clear(check[0]!);
    await markReauth(db, auth.sessionId, now);
    return c.body(null, 204);
  });

  recoveryRoutes(app, kit);
  pinRoutes(app, kit);
  profileRoutes(app, kit);
  staffRoutes(app, kit);
}
