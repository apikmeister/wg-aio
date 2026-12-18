import { can } from "../auth/permissions.js";
import type { Login } from "../auth/permissions.js";
import { mytDay } from "../time.js";

type Booked = { status: string; branchId: string; customerId: string };

// what the check-in route itself would allow: a confirmed Booking due today, by staff who may check it in
export const mayCheckIn = (actor: Login | null | undefined, row: Booked, start: Date, now: Date) =>
  !!actor &&
  row.status === "confirmed" &&
  mytDay(start) === mytDay(now) &&
  can(actor, "checkin.perform", { branchId: row.branchId, customerId: row.customerId }).ok;
