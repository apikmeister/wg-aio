import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, max, sql } from "drizzle-orm";
import { walkInAssignRoute, walkInRegisterRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { newReferralCode } from "../auth/tokens.js";
import { menuFor, pickServices } from "../bookings/menu.js";
import { heaviest, loadBranch, roundToGrid } from "../bookings/schedule.js";
import { walkInWork } from "../board/work.js";
import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import { bay, branch, customer, job, vehicle, walkInEntry } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import type { ProblemSlug } from "../http/problem.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { mytIso } from "../time.js";
import { assignWalkIn, bayFreeAt, earliestPlace, lockQueue, pullWalkInQueue } from "./queue.js";
import type { QueueActor } from "./queue.js";

const normalisedPlate = (plate: string) => plate.toUpperCase().replace(/[^A-Z0-9]/g, "");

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

  // the slug of what stopped the change; another write taking the Bay time first is just-taken
  async function commit<T>(change: (tx: Writer) => Promise<T>) {
    try {
      return { done: await db.transaction(change) };
    } catch (e) {
      if (e instanceof Conflict) return { slug: e.slug };
      if (isExclusionViolation(e) || isDeadlock(e)) return { slug: "just-taken" as ProblemSlug };
      throw e;
    }
  }

  app.openapi(walkInRegisterRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "walkin.manage", { branchId: body.branchId }).ok) return problem(c, 403, "forbidden");
    const [place] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, body.branchId));
    if (!place) return problem(c, 404, "not-found");
    const [known] = await db.select().from(customer).where(eq(customer.phone, body.phone));
    const target = { branchId: body.branchId, ...(known ? { customerId: known.id } : {}) };
    if (!can(actor, "walkin.manage", target).ok) return problem(c, 403, "forbidden");
    if (!known && !can(actor, "customer.create", target).ok) return problem(c, 403, "forbidden");

    const menu = await menuFor(db, body.branchId, body.vehicle.sizeClass, { onlineOnly: false });
    const picked = pickServices(menu, body.serviceIds);
    if (!picked.ok) {
      return problem(c, 422, picked.slug, { errors: [{ path: "serviceIds", message: picked.message }] });
    }
    const lines = picked.items.map((i) => ({
      serviceId: i.id,
      quotationLineId: null,
      customDescription: null,
      priceSen: i.priceSen,
      durationMin: i.durationMin,
      tierDiscountable: true,
    }));
    const work = {
      lines,
      workMin: roundToGrid(lines.reduce((sum, l) => sum + l.durationMin, 0)),
      bayType: heaviest(picked.items.map((i) => i.bayType)),
    };
    const now = await clock.now();
    const at: QueueActor = { branchId: body.branchId, now, byLoginId: actor.id, clientIp: c.get("clientIp") };

    const outcome = await commit(async (tx) => {
      let person = known;
      let created = false;
      if (!person) {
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
        [person] = made ? [made] : await tx.select().from(customer).where(eq(customer.phone, body.phone));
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
            { clientIp: at.clientIp },
            tx,
          );
        }
      }
      const plate = normalisedPlate(body.vehicle.plate);
      let [car] = await tx
        .select()
        .from(vehicle)
        .where(and(eq(vehicle.ownerCustomerId, person!.id), eq(vehicle.plateNormalised, plate)));
      if (!car) {
        [car] = await tx
          .insert(vehicle)
          .values({
            ownerCustomerId: person!.id,
            plate: body.vehicle.plate,
            make: body.vehicle.make ?? null,
            model: body.vehicle.model ?? null,
            sizeClass: body.vehicle.sizeClass,
            isStock: false,
          })
          .returning();
      } else if (car.sizeClass !== body.vehicle.sizeClass) {
        await tx.update(vehicle).set({ sizeClass: body.vehicle.sizeClass }).where(eq(vehicle.id, car.id));
      }

      // cars already waiting get first go at a free Bay
      await pullWalkInQueue(tx, queueDeps, at);
      const schedule = await loadBranch(tx, body.branchId, now);
      const placed = await earliestPlace(tx, schedule, now, work.workMin, work.bayType);
      if (!placed && work.bayType !== "wash") return { refused: "offer-booking" as const };
      const [last] = await tx
        .select({ position: max(walkInEntry.position) })
        .from(walkInEntry)
        .where(eq(walkInEntry.branchId, body.branchId));
      const [entry] = await tx
        .insert(walkInEntry)
        .values({
          branchId: body.branchId,
          customerId: person!.id,
          vehicleId: car!.id,
          serviceIds: picked.items.map((i) => i.id),
          position: (last?.position ?? 0) + 1,
          status: "waiting",
          estimatedStart: placed?.start ?? null,
          mileageKm: body.mileageKm,
        })
        .returning();
      await audit.write(
        {
          action: "walk_in.register",
          actorLoginId: actor.id,
          branchId: body.branchId,
          customerId: person!.id,
          targetType: "walk_in_entry",
          targetId: entry!.id,
          after: { serviceIds: entry!.serviceIds, estimatedStart: placed?.start.toISOString() ?? null },
        },
        { clientIp: at.clientIp },
        tx,
      );
      if (placed && placed.start.getTime() === now.getTime()) {
        await assignWalkIn(tx, queueDeps, at, entry!, work, placed, { sizeClass: body.vehicle.sizeClass, turn: false });
      }
      return { entryId: entry!.id, created };
    });
    if ("slug" in outcome) return problem(c, 409, outcome.slug!);
    const done = outcome.done;
    if ("refused" in done) {
      return problem(c, 422, done.refused, {
        errors: [{ path: "serviceIds", message: "No Bay is free for the whole work before closing; offer a Booking" }],
      });
    }
    return c.json(await walkInView(db, done.entryId, done.created), 201);
  });

  app.openapi(walkInAssignRoute, async (c) => {
    const { id } = c.req.valid("param");
    const [entry] = await db.select().from(walkInEntry).where(eq(walkInEntry.id, id));
    if (!entry) return problem(c, 404, "not-found");
    const actor = c.get("auth").actor;
    const target = { branchId: entry.branchId, customerId: entry.customerId };
    if (!actor || !can(actor, "walkin.manage", target).ok) return problem(c, 403, "forbidden");
    const now = await clock.now();
    const at: QueueActor = { branchId: entry.branchId, now, byLoginId: actor.id, clientIp: c.get("clientIp") };

    const outcome = await commit(async (tx) => {
      await lockQueue(tx, entry.branchId);
      const [fresh] = await tx
        .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass })
        .from(walkInEntry)
        .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
        .where(eq(walkInEntry.id, id))
        .for("update", { of: walkInEntry });
      if (fresh?.entry.status !== "waiting") throw new Conflict("walk-in-not-waiting");
      const work = await walkInWork(tx, fresh.entry.serviceIds, fresh.sizeClass);
      const schedule = await loadBranch(tx, entry.branchId, now);
      const placed = work && (await bayFreeAt(tx, schedule, now, work.workMin, work.bayType));
      if (!work || !placed) throw new Conflict("no-bay-free");
      await assignWalkIn(tx, queueDeps, at, fresh.entry, work, placed, { sizeClass: fresh.sizeClass, turn: true });
    });
    if ("slug" in outcome) return problem(c, 409, outcome.slug!);
    return c.json(await walkInView(db, id, false), 200);
  });
}
