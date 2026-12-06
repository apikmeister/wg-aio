import { eq } from "drizzle-orm";
import QRCode from "qrcode";
import { newToken, sha256 } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { booking } from "../db/schema/index.js";

// exactly what newToken() makes; anything else never reaches the database
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

// the old token stops working the moment a new one is issued
export async function issueCheckInQr(db: Pick<Db, "update">, bookingId: string) {
  const token = newToken();
  await db
    .update(booking)
    .set({ qrTokenHash: sha256(token) })
    .where(eq(booking.id, bookingId));
  return QRCode.toString(token, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
}

export async function resolveCheckInToken(db: Db, token: string) {
  if (!TOKEN_SHAPE.test(token)) return undefined;
  const [row] = await db
    .select({ bookingId: booking.id, customerId: booking.customerId })
    .from(booking)
    .where(eq(booking.qrTokenHash, sha256(token)));
  return row;
}
