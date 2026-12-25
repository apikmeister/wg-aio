import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import {
  demoClockReadRoute,
  demoClockRoute,
  demoLatestCodeRoute,
  demoPersonasRoute,
  demoResetRoute,
  devInboxRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import type { AuthKit } from "../auth/kit.js";
import type { Rule } from "../auth/limits.js";
import type { DemoConfig } from "../config.js";
import { customer, demoState, devInboxMessage } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { addMonths, DAY } from "../time.js";
import type { DemoReset } from "./reset.js";
import { BRANCHES } from "./seed/catalogue.js";
import { CUSTOMER_PERSONAS, personaCustomerId, STAFF, staffId } from "./seed/people.js";

const RESET_RULE: Rule = { limit: 1, windowMs: 30_000 };
const PAGE = 50;

const encodeCursor = (sentAt: Date, id: string) => Buffer.from(`${sentAt.toISOString()}|${id}`).toString("base64url");
function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  const sentAt = new Date(at ?? "");
  const uuid = /^[0-9a-f-]{36}$/i;
  return Number.isNaN(sentAt.getTime()) || !id || !uuid.test(id) ? undefined : { sentAt, id };
}

export function panelRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit, demo: DemoConfig, reset: DemoReset) {
  const { db, clock, limiter, audit, auditCtx, runDue, cache } = kit;

  app.openapi(demoPersonasRoute, async (c) => {
    const { site } = c.req.valid("query");
    if (site === "admin") {
      return c.json(
        {
          personas: STAFF.map((p) => ({
            kind: "staff" as const,
            id: staffId(p.key),
            name: p.name,
            role: p.role,
            branch: p.branch ? { id: BRANCHES[p.branch].id, code: p.branch, name: BRANCHES[p.branch].name } : null,
            story: p.story,
            identifier: p.email,
            password: demo.personaPassword,
          })),
        },
        200,
      );
    }
    const existing = await db
      .select({ phone: customer.phone })
      .from(customer)
      .where(
        inArray(
          customer.phone,
          CUSTOMER_PERSONAS.map((p) => p.phone),
        ),
      );
    const known = new Set(existing.map((r) => r.phone));
    return c.json(
      {
        personas: CUSTOMER_PERSONAS.map((p) => ({
          kind: "customer" as const,
          id: personaCustomerId(p.key),
          name: p.name,
          phone: p.phone,
          language: p.language,
          story: p.story,
          enabled: known.has(p.phone),
        })),
      },
      200,
    );
  });

  app.openapi(demoLatestCodeRoute, async (c) => {
    const { id } = c.req.valid("param");
    const persona = CUSTOMER_PERSONAS.find((p) => personaCustomerId(p.key) === id);
    if (!persona) return problem(c, 404, "not-found");
    const [message] = await db
      .select({ body: devInboxMessage.body })
      .from(devInboxMessage)
      .where(
        and(
          eq(devInboxMessage.toAddress, persona.phone),
          eq(devInboxMessage.channel, "sms"),
          eq(devInboxMessage.event, "auth.otp"),
        ),
      )
      .orderBy(desc(devInboxMessage.createdAt), desc(devInboxMessage.sentAt), desc(devInboxMessage.id))
      .limit(1);
    const code = message && /\b(\d{6})\b/.exec(message.body)?.[1];
    if (!code) return problem(c, 404, "not-found");
    return c.json({ code }, 200);
  });

  app.openapi(demoClockReadRoute, async (c) => c.json({ now: (await clock.now()).toISOString() }, 200));

  app.openapi(demoClockRoute, async (c) => {
    const body = c.req.valid("json");
    const before = await clock.now();
    const target =
      "setTo" in body
        ? new Date(body.setTo)
        : body.advance === "1M"
          ? addMonths(before, 1)
          : new Date(before.getTime() + (body.advance === "7d" ? 7 : 1) * DAY);
    // only Reset demo may go back
    if (target < before) return problem(c, 400, "clock-in-past");
    const offset = target.getTime() - clock.realNow().getTime();
    await db
      .insert(demoState)
      .values({ id: 1, clockOffsetMs: offset })
      .onConflictDoUpdate({ target: demoState.id, set: { clockOffsetMs: offset, updatedAt: sql`now()` } });
    await audit.write(
      { action: "demo.clock_move", before: { now: before.toISOString() }, after: { now: target.toISOString() } },
      auditCtx(c),
    );
    await runDue();
    // the panel refreshes the page as soon as we answer, so the public pages must be fresh first
    await cache.refreshAll();
    return c.json({ now: target.toISOString() }, 200);
  });

  app.openapi(devInboxRoute, async (c) => {
    const { customerId, phone, channel, cursor } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && !after) {
      return problem(c, 400, "validation", { errors: [{ path: "cursor", message: "Not a cursor from this list" }] });
    }
    const where: (SQL | undefined)[] = [
      customerId ? eq(devInboxMessage.toCustomerId, customerId) : undefined,
      phone
        ? or(
            eq(devInboxMessage.toAddress, phone),
            inArray(
              devInboxMessage.toCustomerId,
              db.select({ id: customer.id }).from(customer).where(eq(customer.phone, phone)),
            ),
          )
        : undefined,
      channel ? eq(devInboxMessage.channel, channel) : undefined,
      after
        ? or(
            lt(devInboxMessage.sentAt, after.sentAt),
            and(eq(devInboxMessage.sentAt, after.sentAt), lt(devInboxMessage.id, after.id)),
          )
        : undefined,
    ];
    const rows = await db
      .select()
      .from(devInboxMessage)
      .where(and(...where))
      .orderBy(desc(devInboxMessage.sentAt), desc(devInboxMessage.id))
      .limit(PAGE + 1);
    const page = rows.slice(0, PAGE);
    const last = page[page.length - 1];
    return c.json(
      {
        messages: page.map((m) => ({
          id: m.id,
          channel: m.channel,
          toCustomerId: m.toCustomerId,
          toLoginId: m.toLoginId,
          toAddress: m.toAddress,
          language: m.language,
          event: m.event,
          body: m.body,
          sentAt: m.sentAt.toISOString(),
        })),
        nextCursor: rows.length > PAGE && last ? encodeCursor(last.sentAt, last.id) : null,
      },
      200,
    );
  });

  app.openapi(demoResetRoute, async (c) => {
    c.req.valid("json");
    const now = clock.realNow();
    const wait = await limiter.waitFor([["demo:reset", RESET_RULE]], now);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    await limiter.hit("demo:reset", RESET_RULE, now);
    const outcome = await reset(auditCtx(c));
    if (!outcome.ok) return problem(c, 500, "seed-check-failed", { check: outcome.failedCheck });
    // awaited for the same reason as a clock move
    await cache.refreshAll();
    return c.json({ now: outcome.now.toISOString(), checks: outcome.checks }, 200);
  });
}
