import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, ne } from "drizzle-orm";
import {
  clubEmailAddRoute,
  clubPasswordRoute,
  clubPhoneChangeRoute,
  clubPhoneCodeRoute,
  clubProfileRoute,
  clubProfileUpdateRoute,
  clubSessionRevokeRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { pendingEmail, sendVerifyLink } from "../auth/email-links.js";
import { createAuthKit } from "../auth/kit.js";
import type { Rule } from "../auth/limits.js";
import { meFor } from "../auth/logins.js";
import { createOtpStore } from "../auth/otp.js";
import { OTP_RESEND, refuseOtp } from "../auth/otp-gate.js";
import { hashPassword, passwordProblem } from "../auth/password.js";
import { checkOwnPassword, refusePassword } from "../auth/password-check.js";
import { can } from "../auth/permissions.js";
import { activeSessions, clearSessionCookie, revokeSessions } from "../auth/sessions.js";
import { newOtpCode } from "../auth/tokens.js";
import type { Config } from "../config.js";
import { isUniqueViolation } from "../db/errors.js";
import { customer, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { render } from "../messages/templates.js";
import { maskPhone } from "../phone.js";
import { HOUR, mytIso } from "../time.js";
import { memberCustomerId } from "./member.js";

type Ctx = Context<AppEnv>;
type Fields = { [K in (typeof PROFILE_FIELDS)[number]]?: (typeof customer.$inferSelect)[K] | undefined };
const PROFILE_FIELDS = ["name", "messageLanguage"] as const;
const EMAIL_LOGIN: Rule = { limit: 5, windowMs: HOUR };
// adding an email never answers faster than this, whoever has the address
const EMAIL_FLOOR_MS = 250;

// the signed-in Customer's own details, sign-in methods and sessions
export function memberProfileRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const kit = createAuthKit(config, deps);
  const { db, clock, audit, outbox, limiter, bucket, auditCtx } = kit;
  const otp = createOtpStore(db, config.authSecret);

  // changes go only to the caller's own records
  const mayEdit = (c: Ctx) => can(c.get("member"), "profile.edit", { customerId: memberCustomerId(c) }).ok;

  async function profileOf(c: Ctx) {
    const auth = c.get("auth");
    const [me] = await db
      .select()
      .from(customer)
      .where(eq(customer.id, memberCustomerId(c)));
    const [row] = await db.select().from(login).where(eq(login.id, auth.login.id));
    const sessions = await activeSessions(db, row!.id, "club", clock.realNow());
    return {
      me: meFor(row!, "club"),
      name: me!.name,
      phone: me!.phone,
      messageLanguage: me!.messageLanguage,
      email: row!.email ? { address: row!.email, verified: row!.emailVerifiedAt !== null } : null,
      pendingEmail: await pendingEmail(db, row!.id, clock.realNow()),
      hasPassword: row!.passwordHash !== null,
      sessions: sessions.map((s) => ({
        id: s.id,
        device: s.userAgent,
        createdAt: mytIso(s.createdAt),
        lastSeenAt: mytIso(s.lastSeenAt),
        current: s.id === auth.sessionId,
      })),
    };
  }

  app.openapi(clubProfileRoute, async (c) => c.json(await profileOf(c), 200));

  app.openapi(clubProfileUpdateRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const body = c.req.valid("json");
    const customerId = memberCustomerId(c);
    await db.transaction(async (tx) => {
      const [current] = await tx.select().from(customer).where(eq(customer.id, customerId)).for("update");
      const changed = PROFILE_FIELDS.filter((k) => body[k] !== undefined && body[k] !== current![k]);
      if (!changed.length) return;
      const pick = (from: Fields) => Object.fromEntries(changed.map((k) => [k, from[k]]));
      await tx.update(customer).set(pick(body)).where(eq(customer.id, customerId));
      await audit.write(
        {
          action: "profile.update",
          actorLoginId: c.get("auth").login.id,
          customerId,
          targetType: "customer",
          targetId: customerId,
          before: pick(current!),
          after: pick(body),
        },
        auditCtx(c),
        tx,
      );
    });
    return c.json(await profileOf(c), 200);
  });

  app.openapi(clubSessionRevokeRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const auth = c.get("auth");
    const { id } = c.req.valid("param");
    const now = clock.realNow();
    // another Login's session, or one already over, looks the same as one that isn't there
    const active = await activeSessions(db, auth.login.id, "club", now);
    if (!active.some((s) => s.id === id)) return problem(c, 404, "not-found");
    const count = await revokeSessions(db, auth.login.id, now, { site: "club", onlyId: id });
    if (count === 0) return problem(c, 404, "not-found");

    if (id === auth.sessionId) clearSessionCookie(c);
    await audit.write(
      {
        action: "auth.sessions_revoked",
        actorLoginId: auth.login.id,
        customerId: memberCustomerId(c),
        targetType: "session",
        targetId: id,
        after: { count, reason: "one_session" },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  });

  // a Customer signed in by code sets a first password freely; after that the current one is needed
  app.openapi(clubPasswordRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const auth = c.get("auth");
    const { currentPassword, newPassword } = c.req.valid("json");
    const [row] = await db.select().from(login).where(eq(login.id, auth.login.id));
    const first = row!.passwordHash === null;
    if (!first) {
      // 403, not 401: the web client reads a 401 as signed out
      if (currentPassword === undefined) return problem(c, 403, "current-password-required");
      const checked = await checkOwnPassword(kit, c, row!, currentPassword, "auth.password_change_failed");
      if (checked.result === "locked") {
        return problem(c, 429, "locked", { retryAfterSeconds: checked.retryAfterSeconds });
      }
      if (checked.result === "wrong") return problem(c, 403, "wrong-password");
    }
    const weak = passwordProblem(newPassword);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "newPassword", message: weak }] });

    const passwordHash = await hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.update(login).set({ passwordHash }).where(eq(login.id, row!.id));
      const count = await revokeSessions(tx, row!.id, clock.realNow(), { exceptId: auth.sessionId });
      await audit.write(
        {
          action: first ? "auth.password_set" : "auth.password_changed",
          actorLoginId: row!.id,
          customerId: memberCustomerId(c),
          targetType: "login",
          targetId: row!.id,
          after: { sessionsRevoked: count },
        },
        auditCtx(c),
        tx,
      );
    });
    return c.body(null, 204);
  });

  // whether the number is free is only said once the code proves the caller holds it
  app.openapi(clubPhoneCodeRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const { phone } = c.req.valid("json");
    const [me] = await db
      .select()
      .from(customer)
      .where(eq(customer.id, memberCustomerId(c)));
    if (me!.phone === phone) return problem(c, 409, "same-phone");
    const now = clock.realNow();
    const refused = await refuseOtp(kit, c, phone, now);
    if (refused) return refused;

    const code = newOtpCode();
    await otp.issue(phone, "change_phone", code, now);
    await outbox.send({
      channel: "sms",
      toAddress: phone,
      toCustomerId: me!.id,
      language: me!.messageLanguage,
      event: "auth.change_phone_otp",
      body: render("otp", me!.messageLanguage, { code }),
    });
    return c.json({ resendInSeconds: OTP_RESEND.windowMs / 1000 }, 202);
  });

  app.openapi(clubPhoneChangeRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const { phone, code } = c.req.valid("json");
    const now = clock.realNow();
    const checked = await otp.check(phone, "change_phone", code, now);
    if (!checked.ok) return problem(c, 403, "wrong-code", { attemptsLeft: checked.attemptsLeft });

    const auth = c.get("auth");
    const customerId = memberCustomerId(c);
    const moved = await db
      .transaction(async (tx) => {
        const [me] = await tx.select().from(customer).where(eq(customer.id, customerId)).for("update");
        // a merged record keeps its phone, so it still counts as taken
        const [holder] = await tx.select({ id: customer.id }).from(customer).where(eq(customer.phone, phone));
        const [other] = await tx
          .select({ id: login.id })
          .from(login)
          .where(and(eq(login.phone, phone), ne(login.id, auth.login.id)));
        if (holder || other) return false;
        // the Login's phone follows the Customer's through their shared key
        await tx.update(customer).set({ phone }).where(eq(customer.id, customerId));
        const count = await revokeSessions(tx, auth.login.id, now, { exceptId: auth.sessionId });
        await audit.write(
          {
            action: "auth.phone_changed",
            actorLoginId: auth.login.id,
            customerId,
            targetType: "customer",
            targetId: customerId,
            before: { phone: maskPhone(me!.phone) },
            after: { phone: maskPhone(phone), sessionsRevoked: count },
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
    if (!moved) return problem(c, 409, "phone-taken");
    return c.json(await profileOf(c), 200);
  });

  app.openapi(clubEmailAddRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const { email, password } = c.req.valid("json");
    const signedIn = c.get("auth").login;
    // the email is how Forgot resets the password, so it never moves on a session alone
    if (signedIn.passwordHash) {
      const refused = await refusePassword(kit, c, password);
      if (refused) return refused;
    }

    const now = clock.realNow();
    const check = [bucket("email:login", signedIn.id), EMAIL_LOGIN] as const;
    const wait = await limiter.waitFor([check], now);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    await limiter.hitAll([check], now);

    const [me] = await db
      .select()
      .from(customer)
      .where(eq(customer.id, memberCustomerId(c)));
    const asker = { loginId: signedIn.id, customerId: me!.id, language: me!.messageLanguage };
    const floor = new Promise((r) => setTimeout(r, EMAIL_FLOOR_MS));
    await Promise.all([floor, sendVerifyLink(kit, asker, email, { origin: config.origins.club }, now)]);
    return c.body(null, 202);
  });
}
