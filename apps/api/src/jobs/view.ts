import type { Db } from "../db/client.js";
import type { job } from "../db/schema/index.js";
import { agreedWorkView } from "./agreed-work.js";

export async function adminJobView(db: Pick<Db, "select">, row: typeof job.$inferSelect) {
  return {
    id: row.id,
    code: row.code,
    step: row.step,
    branchId: row.branchId,
    bookingId: row.bookingId,
    customerId: row.customerId,
    vehicleId: row.vehicleId,
    sizeClass: row.sizeClass,
    mileageKm: row.mileageKm,
    damageNotes: row.damageNotes,
    assignedDetailerId: row.assignedDetailerId,
    agreedWork: await agreedWorkView(db, row),
  };
}
