import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { clubNotificationReadRoute, clubNotificationsReadAllRoute, clubNotificationsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { booking, branch, customer, job, notification, vehicle } from "../db/schema/index.js";
import { badCursor, decodeCursor, encodeCursor, micros, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { vehicleName } from "../jobs/messages.js";
import { bellTarget, bellText } from "../messages/bell.js";
import type { BellCar } from "../messages/bell.js";
import { mytIso } from "../time.js";
import { mayEdit, memberCustomerId } from "./member.js";

const PAGE = 20;
const createdMicros = micros(notification.createdAt);

type Params = Record<string, unknown>;

// the car behind each message on the page, by the id of the Job, Booking or Vehicle saved with it
async function carsBehind(db: Pick<Db, "select">, pageParams: Params[]) {
  const ids = (key: string) => [...new Set(pageParams.map((p) => p[key]).filter((v) => typeof v === "string"))];
  const [jobs, bookings, vehicles] = [ids("jobId"), ids("bookingId"), ids("vehicleId")];
  const cars = new Map<string, BellCar>();
  const plain = { plate: vehicle.plate, make: vehicle.make, model: vehicle.model };
  const keep = (
    rows: { id: string; plate: string | null; make: string | null; model: string | null; branch?: unknown }[],
  ) => rows.forEach((r) => cars.set(r.id, { name: vehicleName(r), branch: r.branch }));
  if (jobs.length > 0) {
    keep(
      await db
        .select({ id: job.id, ...plain, branch: branch.name })
        .from(job)
        .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
        .innerJoin(branch, eq(branch.id, job.branchId))
        .where(inArray(job.id, jobs)),
    );
  }
  if (bookings.length > 0) {
    keep(
      await db
        .select({ id: booking.id, ...plain, branch: branch.name })
        .from(booking)
        .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
        .innerJoin(branch, eq(branch.id, booking.branchId))
        .where(inArray(booking.id, bookings)),
    );
  }
  if (vehicles.length > 0) {
    keep(
      await db
        .select({ id: vehicle.id, ...plain })
        .from(vehicle)
        .where(inArray(vehicle.id, vehicles)),
    );
  }
  return (p: Params) => cars.get((p.bookingId ?? p.jobId ?? p.vehicleId) as string);
}

// the bell: only ever the signed-in Customer's own
export function notificationRoutes(app: OpenAPIHono<AppEnv>, { db, clock }: Deps) {
  app.openapi(clubNotificationsRoute, async (c) => {
    const customerId = memberCustomerId(c);
    const { cursor, limit = PAGE } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);

    const [me] = await db
      .select({ language: customer.messageLanguage })
      .from(customer)
      .where(eq(customer.id, customerId));
    const rows = await db
      .select({ n: notification, at: createdMicros })
      .from(notification)
      .where(
        and(
          eq(notification.customerId, customerId),
          after
            ? sql`(${createdMicros}::bigint, ${notification.id}) < (${after.micros}::bigint, ${after.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(notification.createdAt), desc(notification.id))
      .limit(limit + 1);
    const [unread] = await db
      .select({ count: count() })
      .from(notification)
      .where(and(eq(notification.customerId, customerId), isNull(notification.readAt)));

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const language = me!.language;
    const carOf = await carsBehind(
      db,
      page.map(({ n }) => n.params as Params),
    );
    return c.json(
      {
        notifications: page.map(({ n }) => {
          const params = n.params as Params;
          return {
            id: n.id,
            event: n.event,
            text: bellText(n.event, params, language, carOf(params)),
            target: bellTarget(n.event, params),
            createdAt: mytIso(n.createdAt),
            readAt: n.readAt ? mytIso(n.readAt) : null,
          };
        }),
        unread: unread!.count,
        language,
        nextCursor: rows.length > limit && last ? encodeCursor(last.at, last.n.id) : null,
      },
      200,
    );
  });

  // someone else's notification looks the same as one that isn't there
  app.openapi(clubNotificationReadRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    const mine = and(eq(notification.id, c.req.valid("param").id), eq(notification.customerId, memberCustomerId(c)));
    const [found] = await db.select({ readAt: notification.readAt }).from(notification).where(mine);
    if (!found) return problem(c, 404, "not-found");
    if (!found.readAt) {
      await db
        .update(notification)
        .set({ readAt: clock.realNow() })
        .where(and(mine, isNull(notification.readAt)));
    }
    return c.body(null, 204);
  });

  app.openapi(clubNotificationsReadAllRoute, async (c) => {
    if (!mayEdit(c)) return problem(c, 404, "not-found");
    await db
      .update(notification)
      .set({ readAt: clock.realNow() })
      .where(and(eq(notification.customerId, memberCustomerId(c)), isNull(notification.readAt)));
    return c.body(null, 204);
  });
}
