import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { customer, notification } from "../db/schema/index.js";

const CLAIMED = "points.claimed";

// Points earned before the first sign-in are news to the Customer, so they go on the bell
export async function noteClaim(tx: Pick<Db, "insert">, claimed: typeof customer.$inferSelect) {
  const points = claimed.pointsBalance + claimed.pointsPending;
  if (points <= 0) return;
  await tx.insert(notification).values({ customerId: claimed.id, event: CLAIMED, params: { points } });
}

// Home shows the claim until its notification is read
export async function unreadClaim(db: Pick<Db, "select">, customerId: string) {
  const [note] = await db
    .select({ id: notification.id, params: notification.params })
    .from(notification)
    .where(and(eq(notification.customerId, customerId), eq(notification.event, CLAIMED), isNull(notification.readAt)))
    .orderBy(desc(notification.createdAt))
    .limit(1);
  return note ? { points: (note.params as { points: number }).points, notificationId: note.id } : null;
}
