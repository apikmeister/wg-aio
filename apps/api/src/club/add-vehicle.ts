import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { VehicleCreateBody, VehicleSummary } from "@wg/contract";
import type { AuditWriter } from "../audit.js";
import type { Db } from "../db/client.js";
import { ownershipTransfer, vehicle } from "../db/schema/index.js";
import { normalisePlate } from "../plate.js";

type Body = z.infer<typeof VehicleCreateBody>;
type Actor = { loginId: string; customerId: string; clientIp?: string | undefined };
type Added =
  | { ok: true; vehicle: z.infer<typeof VehicleSummary> }
  | { ok: false; reason: "already-in-garage" | "vehicle-not-addable" };

const tidy = (plate: string) => plate.trim().toUpperCase().replace(/\s+/g, " ");

export async function addVehicle(db: Db, audit: AuditWriter, actor: Actor, body: Body): Promise<Added> {
  const plate = tidy(body.plate);
  const key = normalisePlate(plate);
  const { customerId } = actor;
  const by = { actorLoginId: actor.loginId, customerId };
  const ctx = { clientIp: actor.clientIp };

  return db.transaction(async (tx) => {
    // one add per plate at a time, so two taps can't make two Vehicles
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`vehicle-plate:${key}`}, 0))`);
    const found = await tx
      .select()
      .from(vehicle)
      .where(eq(vehicle.plateNormalised, key))
      .orderBy(desc(vehicle.updatedAt), desc(vehicle.id));
    const heldForMe = found.length
      ? await tx
          .select({ id: ownershipTransfer.id })
          .from(ownershipTransfer)
          .where(
            and(
              inArray(
                ownershipTransfer.vehicleId,
                found.map((v) => v.id),
              ),
              eq(ownershipTransfer.toCustomerId, customerId),
              eq(ownershipTransfer.status, "held"),
            ),
          )
      : [];

    if (heldForMe.length || found.some((v) => v.ownerCustomerId === customerId)) {
      return { ok: false, reason: "already-in-garage" };
    }
    // Stock is sold through the showroom, and the refusal doesn't say so
    if (found.some((v) => v.isStock)) return { ok: false, reason: "vehicle-not-addable" };

    const theirs = found[0];
    if (theirs) {
      const [transfer] = await tx
        .insert(ownershipTransfer)
        .values({
          vehicleId: theirs.id,
          fromCustomerId: theirs.ownerCustomerId,
          toCustomerId: customerId,
          status: "held",
        })
        .returning();
      await audit.write(
        {
          ...by,
          action: "vehicle.transfer.hold",
          targetType: "ownership_transfer",
          targetId: transfer!.id,
          after: { status: "held", vehicleId: theirs.id },
        },
        ctx,
        tx,
      );
      return { ok: true, vehicle: { id: theirs.id, plate: theirs.plate, ownership: "held" } };
    }

    const details = {
      plate,
      make: body.make,
      model: body.model,
      colour: body.colour ?? null,
      sizeClass: body.sizeClass,
    };
    const [row] = await tx
      .insert(vehicle)
      .values({ ...details, ownerCustomerId: customerId, isStock: false })
      .returning();
    await audit.write(
      {
        ...by,
        action: "vehicle.add",
        targetType: "vehicle",
        targetId: row!.id,
        after: details,
      },
      ctx,
      tx,
    );
    const v = row!;
    return {
      ok: true,
      vehicle: {
        id: v.id,
        plate: v.plate,
        make: v.make,
        model: v.model,
        colour: v.colour,
        year: v.year,
        sizeClass: v.sizeClass,
        ownership: "owned",
        warranties: [],
      },
    };
  });
}
