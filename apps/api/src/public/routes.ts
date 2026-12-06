import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, eq, or } from "drizzle-orm";
import { publicCatalogueRoute, publicClockRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { serviceSummary } from "../catalogue.js";
import { service, serviceRate } from "../db/schema/index.js";

export function publicRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  app.openapi(publicClockRoute, async (c) => c.json({ now: (await clock.now()).toISOString() }, 200));

  // staff-only Services such as the Inspection Visit stay off the public list
  app.openapi(publicCatalogueRoute, async (c) => {
    const services = await db
      .select()
      .from(service)
      .where(or(eq(service.bookableOnline, true), eq(service.pricing, "quotation")))
      .orderBy(asc(service.sort), asc(service.code));
    const rates = await db.select().from(serviceRate).orderBy(asc(serviceRate.sizeClass));
    return c.json(
      {
        services: services.map((s) => ({
          ...serviceSummary(s),
          pricing: s.pricing,
          rates: rates
            .filter((r) => r.serviceId === s.id)
            .map(({ sizeClass, priceSen, durationMin }) => ({ sizeClass, priceSen, durationMin })),
        })),
      },
      200,
    );
  });
}
