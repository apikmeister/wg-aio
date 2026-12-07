import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, max, sql } from "drizzle-orm";
import { walkInAssignRoute, walkInOptionsRoute, walkInRegisterRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { newReferralCode } from "../auth/tokens.js";
import { addOnRules, menuFor, pickServices } from "../bookings/menu.js";
import { loadBranch, suits } from "../bookings/schedule.js";
import { currentTerms } from "../bookings/terms.js";
import type { Db } from "../db/client.js";
import { bay, branch, customer, job, termsAcceptance, vehicle, walkInEntry } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { walkInWork } from "../scheduling/work.js";
import { normalisePlate } from "../plate.js";
import { mytIso } from "../time.js";
import { allBut, assignFromQueue, assignWalkIn, bayFreeAt, estimateStarts, lockQueue, waitingCars } from "./queue.js";
import type { Placed, QueueContext } from "./queue.js";

// no Customer has the nil id, so a new phone reads the current Booking Terms as not yet accepted
const NOBODY = "00000000-0000-0000-0000-000000000000";

async function walkInView(db: Pick<Db, "select">, entryId: string, created: boolean) {
  const [row] = await db
    .select({
      entry: walkInEntry,
      name: customer.name,
      jobCode: job.code,
      bayId: bay.id,
      bayCode: bay.code,
      start: sql<string | null>`lower(${job.occupiedRange})`,
      end: sql<string | null>`upper(${job.occupiedRange})`,
    })
    .from(walkInEntry)
    .innerJoin(customer, eq(customer.id, walkInEntry.customerId))
    .leftJoin(job, eq(job.id, walkInEntry.jobId))
    .leftJoin(bay, eq(bay.id, job.bayId))
    .where(eq(walkInEntry.id, entryId));
  const { entry } = row!;
  return {
    id: entry.id,
    status: entry.status,
    position: entry.position,
    estimatedStart: entry.estimatedStart ? mytIso(entry.estimatedStart) : null,
    customer: { id: entry.customerId, name: row!.name, created },
    vehicleId: entry.vehicleId,
    job:
      entry.jobId && row!.bayId && row!.start && row!.end
        ? {
            id: entry.jobId,
            code: row!.jobCode!,
            bayId: row!.bayId,
            bayCode: row!.bayCode!,
            start: mytIso(new Date(row!.start)),
            end: mytIso(new Date(row!.end)),
          }
        : null,
  };
}

export function walkInRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;
  const queueDeps = { outbox, audit };

  app.openapi(walkInOptionsRoute, async (c) => {
    const { branchId, sizeClass } = c.req.valid("query");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "walkin.manage", { branchId }).ok) return problem(c, 403, "forbidden");
    const [branchRow] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!branchRow) return problem(c, 404, "not-found");
    // the same menu registering checks against
    const menu = await menuFor(db, branchId, sizeClass, { onlineOnly: false });
    const terms = await currentTerms(db, NOBODY, await clock.now());
    return c.json(
      {
        branchId,
        sizeClass,
        services: menu.map(({ id, code, name, bayType, isAddOn, priceSen, durationMin }) => ({
          id,
          code,
          name,
          bayType,
          isAddOn,
          priceSen,
          durationMin,
        })),
        addOnRules: addOnRules(menu),
        termsVersion: terms?.version ?? null,
      },
      200,
    );
  });

  app.openapi(walkInRegisterRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "walkin.manage", { branchId: body.branchId }).ok) return problem(c, 403, "forbidden");
    const [branchRow] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, body.branchId));
    if (!branchRow) return problem(c, 404, "not-found");
    const [known] = await db.select().from(customer).where(eq(customer.phone, body.phone));
    const target = { branchId: body.branchId, ...(known ? { customerId: known.id } : {}) };
    if (!can(actor, "walkin.manage", target).ok) return problem(c, 403, "forbidden");
    if (!known && !can(actor, "customer.create", target).ok) return problem(c, 403, "forbidden");

    const now = await clock.now();
    const terms = await currentTerms(db, known?.id ?? NOBODY, now);
    if (terms && body.termsAcceptedVersion !== terms.version) return problem(c, 422, "terms-not-accepted");
    const menu = await menuFor(db, body.branchId, body.vehicle.sizeClass, { onlineOnly: false });
    const picked = pickServices(menu, body.serviceIds);
    if (!picked.ok) {
      return problem(c, 422, picked.slug, { errors: [{ path: "serviceIds", message: picked.message }] });
    }
    const work = await walkInWork(db, body.serviceIds, body.vehicle.sizeClass);
    if (!work) return problem(c, 422, "service-not-offered");
    const schedule = await loadBranch(db, body.branchId, now);
    const { placement } = body;
    if (placement.to === "bay") {
      const chosen = schedule.bays.find((b) => b.id === placement.bayId);
      if (!chosen || !suits(chosen.type, work.bayType)) return problem(c, 422, "bay-unsuitable");
    }
    const ctx: QueueContext = { branchId: body.branchId, now, byLoginId: actor.id, clientIp: c.get("clientIp") };

    let registered = { entryId: "", created: false };
    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        let customerRow = known;
        let created = false;
        if (!customerRow) {
          const [made] = await tx
            .insert(customer)
            .values({
              phone: body.phone,
              name: body.name ?? "",
              messageLanguage: body.messageLanguage,
              tier: "silver",
              referralCode: newReferralCode(),
            })
            .onConflictDoNothing({ target: customer.phone })
            .returning();
          created = !!made;
          // someone registered the same phone a moment ago
          [customerRow] = made ? [made] : await tx.select().from(customer).where(eq(customer.phone, body.phone));
          if (made) {
            await audit.write(
              {
                action: "customer.create",
                actorLoginId: actor.id,
                branchId: body.branchId,
                customerId: made.id,
                targetType: "customer",
                targetId: made.id,
                after: { via: "walk_in", messageLanguage: body.messageLanguage },
              },
              { clientIp: ctx.clientIp },
              tx,
            );
          }
        }
        const customerId = customerRow!.id;
        if (terms) {
          const [accepted] = await tx
            .insert(termsAcceptance)
            .values({
              customerId,
              termsVersionId: terms.id,
              acceptedAt: now,
              channel: "at_checkin",
              recordedByLoginId: actor.id,
            })
            .onConflictDoNothing()
            .returning({ at: termsAcceptance.acceptedAt });
          if (accepted) {
            await audit.write(
              {
                action: "terms.accept",
                actorLoginId: actor.id,
                branchId: body.branchId,
                customerId,
                targetType: "customer",
                targetId: customerId,
                after: { version: terms.version, channel: "at_checkin", via: "walk_in" },
              },
              { clientIp: ctx.clientIp },
              tx,
            );
          }
        }

        const plate = normalisePlate(body.vehicle.plate);
        let [vehicleRow] = await tx
          .select()
          .from(vehicle)
          .where(and(eq(vehicle.ownerCustomerId, customerId), eq(vehicle.plateNormalised, plate)));
        if (!vehicleRow) {
          [vehicleRow] = await tx
            .insert(vehicle)
            .values({
              ownerCustomerId: customerId,
              plate: body.vehicle.plate,
              make: body.vehicle.make ?? null,
              model: body.vehicle.model ?? null,
              sizeClass: body.vehicle.sizeClass,
              isStock: false,
            })
            .returning();
        } else if (vehicleRow.sizeClass !== body.vehicle.sizeClass) {
          await tx.update(vehicle).set({ sizeClass: body.vehicle.sizeClass }).where(eq(vehicle.id, vehicleRow.id));
        }

        await lockQueue(tx, body.branchId);
        let placed: Placed | undefined;
        let estimatedStart: Date | null = null;
        if (placement.to === "bay") {
          placed = await bayFreeAt(tx, schedule, now, work, allBut(schedule, placement.bayId));
          if (!placed) throw new Conflict("no-bay-free");
          estimatedStart = placed.start;
        } else {
          const ahead = await waitingCars(tx, body.branchId);
          const starts = await estimateStarts(tx, schedule, now, [...ahead.map((a) => a.work), work]);
          estimatedStart = starts.at(-1) ?? null;
          // a wash still joins the queue; detailing that can't finish today is offered a Booking
          if (!estimatedStart && work.bayType !== "wash") throw new Conflict("no-bay-before-closing");
        }

        const [last] = await tx
          .select({ position: max(walkInEntry.position) })
          .from(walkInEntry)
          .where(eq(walkInEntry.branchId, body.branchId));
        const [entry] = await tx
          .insert(walkInEntry)
          .values({
            branchId: body.branchId,
            customerId,
            vehicleId: vehicleRow!.id,
            serviceIds: body.serviceIds,
            position: (last?.position ?? 0) + 1,
            status: "waiting",
            estimatedStart,
            mileageKm: body.mileageKm,
          })
          .returning();
        await audit.write(
          {
            action: "walk_in.register",
            actorLoginId: actor.id,
            branchId: body.branchId,
            customerId,
            targetType: "walk_in_entry",
            targetId: entry!.id,
            after: {
              serviceIds: entry!.serviceIds,
              placement: placement.to,
              estimatedStart: estimatedStart?.toISOString() ?? null,
            },
          },
          { clientIp: ctx.clientIp },
          tx,
        );
        if (placed) {
          await assignWalkIn(tx, {
            deps: queueDeps,
            ctx,
            entry: entry!,
            work,
            placed,
            sizeClass: body.vehicle.sizeClass,
            turn: false,
          });
        }
        registered = { entryId: entry!.id, created };
      },
      "just-taken",
    );
    if (conflict === "no-bay-before-closing") {
      return problem(c, 422, conflict, {
        errors: [{ path: "serviceIds", message: "No Bay is free for the whole work before closing; offer a Booking" }],
      });
    }
    if (conflict) return problem(c, 409, conflict);
    return c.json(await walkInView(db, registered.entryId, registered.created), 201);
  });

  app.openapi(walkInAssignRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { bayId } = c.req.valid("json");
    const [entry] = await db.select().from(walkInEntry).where(eq(walkInEntry.id, id));
    if (!entry) return problem(c, 404, "not-found");
    const actor = c.get("auth").actor;
    const target = { branchId: entry.branchId, customerId: entry.customerId };
    if (!actor || !can(actor, "walkin.manage", target).ok) return problem(c, 403, "forbidden");
    const now = await clock.now();
    const ctx: QueueContext = { branchId: entry.branchId, now, byLoginId: actor.id, clientIp: c.get("clientIp") };

    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        await assignFromQueue(tx, queueDeps, ctx, { entryId: id, bayId });
      },
      "just-taken",
    );
    if (conflict === "bay-unsuitable") return problem(c, 422, conflict);
    if (conflict) return problem(c, 409, conflict);
    return c.json(await walkInView(db, id, false), 200);
  });
}
