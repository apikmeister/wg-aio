import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { branchServicesSettingRoute, putBranchServicesSettingRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { ON_THE_BOARD } from "../bookings/schedule.js";
import type { Db } from "../db/client.js";
import { booking, bookingLine, branchService, service } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { branchRefs, knownBranches } from "./branch-refs.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

// each Branch's public page is where what it offers belongs
const OFFERS: Area = { name: "branch_services", needsPassword: false, refreshes: ["branches"] };

export async function settingsServices(db: Pick<Db, "select">) {
  const rows = await db
    .select({ id: service.id, code: service.code, name: service.name })
    .from(service)
    .orderBy(asc(service.sort), asc(service.code));
  return rows.map((r) => ({ ...r, name: r.name as z.infer<typeof Translated> }));
}

// a Booking still to come at the Branch with one of these Services
async function stillBooked(tx: Writer, branchId: string, serviceIds: string[], now: Date) {
  if (!serviceIds.length) return false;
  const [line] = await tx
    .select({ id: bookingLine.id })
    .from(bookingLine)
    .innerJoin(booking, eq(booking.id, bookingLine.bookingId))
    .where(
      and(
        eq(booking.branchId, branchId),
        inArray(booking.status, [...ON_THE_BOARD]),
        gt(sql`upper(${booking.timeRange})`, now),
        inArray(bookingLine.serviceId, serviceIds),
      ),
    )
    .limit(1);
  return !!line;
}

export function branchServicesRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(branchServicesSettingRoute, async (c) => {
    const refused = mayReadArea(c, OFFERS);
    if (refused) return refused;
    const [branches, services, rows] = await Promise.all([
      branchRefs(deps.db),
      settingsServices(deps.db),
      deps.db.select().from(branchService),
    ]);
    const offers = branches.map((b) => ({
      branchId: b.id,
      serviceIds: services
        .filter((s) => rows.some((r) => r.branchId === b.id && r.serviceId === s.id))
        .map((s) => s.id),
    }));
    return c.json({ branches, services, offers }, 200);
  });

  // dropping a Service only stops new Bookings; those made keep their lines
  app.openapi(putBranchServicesSettingRoute, async (c) => {
    const { offers } = c.req.valid("json");
    const now = await deps.clock.now();
    const result = await saveArea(c, deps, OFFERS, async (tx) => {
      await knownBranches(
        tx,
        offers.map((o) => o.branchId),
      );
      const services = await settingsServices(tx);
      if (offers.some((o) => o.serviceIds.some((id) => !services.some((s) => s.id === id)))) {
        throw new Conflict("unknown-service");
      }
      const stored = await tx
        .select()
        .from(branchService)
        .where(
          inArray(
            branchService.branchId,
            offers.map((o) => o.branchId),
          ),
        )
        .for("update");
      const codes = (ids: string[]) =>
        services
          .filter((s) => ids.includes(s.id))
          .map((s) => s.code)
          .sort();

      const moved = [];
      for (const { branchId, serviceIds } of offers) {
        const had = stored.filter((r) => r.branchId === branchId).map((r) => r.serviceId);
        const dropped = had.filter((id) => !serviceIds.includes(id));
        const added = serviceIds.filter((id) => !had.includes(id));
        if (!dropped.length && !added.length) continue;
        if (await stillBooked(tx, branchId, dropped, now)) throw new Conflict("service-in-use");
        if (dropped.length) {
          await tx
            .delete(branchService)
            .where(and(eq(branchService.branchId, branchId), inArray(branchService.serviceId, dropped)));
        }
        if (added.length) await tx.insert(branchService).values(added.map((serviceId) => ({ branchId, serviceId })));
        moved.push({ branchId, before: codes(had), after: codes(serviceIds) });
      }
      return {
        saved: { offers },
        changed: moved.length
          ? {
              before: { offers: moved.map((m) => ({ branchId: m.branchId, services: m.before })) },
              after: { offers: moved.map((m) => ({ branchId: m.branchId, services: m.after })) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
