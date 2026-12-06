import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, gt } from "drizzle-orm";
import { checkoutRoute, checkoutSimulateRoute, ONLINE_METHODS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { booking, branch, onlineCheckout, payment } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { sendBookingConfirmed } from "./confirmed.js";

type Found = { checkout: typeof onlineCheckout.$inferSelect; booking: typeof booking.$inferSelect };

class Lost extends Error {}

// the mock payment page for a Booking's Deposit
export function checkoutRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's checkout looks the same as one that isn't there
  async function find(c: Context<AppEnv>, id: string, permission: Permission): Promise<Found | undefined> {
    const [row] = await db
      .select({ checkout: onlineCheckout, booking })
      .from(onlineCheckout)
      .innerJoin(booking, eq(booking.id, onlineCheckout.bookingId))
      .where(eq(onlineCheckout.id, id));
    return row && can(c.get("member"), permission, { customerId: row.booking.customerId }).ok ? row : undefined;
  }

  const view = ({ checkout, booking: b }: Found, now: Date) => {
    const msLeft = checkout.expiresAt.getTime() - now.getTime();
    const open = checkout.status === "open";
    return {
      id: checkout.id,
      purpose: checkout.purpose,
      amountSen: checkout.amountSen,
      status: open && msLeft <= 0 ? ("expired" as const) : checkout.status,
      expiresAt: checkout.expiresAt.toISOString(),
      secondsLeft: open ? Math.max(0, Math.ceil(msLeft / 1000)) : 0,
      methods: [...ONLINE_METHODS],
      booking: { id: b.id, code: b.code, status: b.status },
    };
  };

  app.openapi(checkoutRoute, async (c) => {
    const found = await find(c, c.req.valid("param").id, "club.view");
    if (!found) return problem(c, 404, "not-found");
    return c.json(view(found, await clock.now()), 200);
  });

  app.openapi(checkoutSimulateRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { method, outcome } = c.req.valid("json");
    const found = await find(c, id, "booking.create");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    const succeeded = (f: Found) => c.json({ outcome: "succeeded" as const, checkout: view(f, now) }, 200);

    // a repeat gets the first result
    if (found.checkout.status === "succeeded") return succeeded(found);
    if (found.checkout.status !== "open" || found.checkout.expiresAt <= now) {
      return problem(c, 409, "checkout-expired");
    }
    if (outcome === "failure") return c.json({ outcome: "failed" as const, checkout: view(found, now) }, 200);

    await db
      .transaction(async (tx) => {
        // the Booking row first, the same order the hold release takes them in
        const [confirmed] = await tx
          .update(booking)
          .set({ status: "confirmed" })
          .where(and(eq(booking.id, found.booking.id), eq(booking.status, "tentative"), gt(booking.holdExpiresAt, now)))
          .returning();
        if (!confirmed) throw new Lost();
        const [closed] = await tx
          .update(onlineCheckout)
          .set({ status: "succeeded" })
          .where(and(eq(onlineCheckout.id, id), eq(onlineCheckout.status, "open")))
          .returning();
        if (!closed) throw new Lost();
        const [place] = await tx
          .select({ companyId: branch.companyId })
          .from(branch)
          .where(eq(branch.id, confirmed.branchId));
        const [row] = await tx
          .insert(payment)
          .values({
            bookingId: confirmed.id,
            companyId: place!.companyId,
            branchId: confirmed.branchId,
            kind: "deposit",
            channel: "online",
            method,
            amountSen: closed.amountSen,
            status: "succeeded",
            paidAt: now,
            sourceKey: id,
          })
          .returning();
        const by = {
          actorLoginId: c.get("auth").login.id,
          branchId: confirmed.branchId,
          customerId: confirmed.customerId,
        };
        const ctx = { clientIp: c.get("clientIp") };
        await audit.write(
          {
            ...by,
            action: "payment.create",
            targetType: "payment",
            targetId: row!.id,
            after: { kind: "deposit", method, amountSen: row!.amountSen, bookingId: confirmed.id },
          },
          ctx,
          tx,
        );
        await audit.write(
          {
            ...by,
            action: "booking.confirm",
            targetType: "booking",
            targetId: confirmed.id,
            before: { status: "tentative" },
            after: { status: "confirmed" },
          },
          ctx,
          tx,
        );
        await sendBookingConfirmed(tx, outbox, confirmed.id);
      })
      .catch((e: unknown) => {
        if (!(e instanceof Lost)) throw e;
      });

    // a repeat racing this one may have got there first
    const latest = await find(c, id, "booking.create");
    return latest?.checkout.status === "succeeded" ? succeeded(latest) : problem(c, 409, "checkout-expired");
  });
}
