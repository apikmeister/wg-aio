import { and, eq, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { TOKEN_SHAPE, keyed, sha256 } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { booking } from "../db/schema/index.js";

type Refusal = { ok: false; reason: "not-found" | "conflict" };

const tokenFor = (secret: string, bookingId: string, version: number) =>
  keyed(keyed(secret, "check-in-qr"), `${bookingId}:${version}`).toString("base64url");

// the same token until the version is bumped, so the QR can be fetched again
export async function checkInQr(
  db: Db,
  secret: string,
  customerId: string,
  bookingId: string,
): Promise<{ ok: true; svg: string } | Refusal> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ status: booking.status, version: booking.qrVersion, hash: booking.qrTokenHash })
      .from(booking)
      .where(and(eq(booking.id, bookingId), eq(booking.customerId, customerId)))
      .for("update");
    if (!row) return { ok: false, reason: "not-found" };
    if (row.status !== "confirmed") return { ok: false, reason: "conflict" };
    const token = tokenFor(secret, bookingId, row.version);
    const hash = sha256(token);
    if (!hash.equals(row.hash)) await tx.update(booking).set({ qrTokenHash: hash }).where(eq(booking.id, bookingId));
    const svg = await QRCode.toString(token, { type: "svg", errorCorrectionLevel: "M", margin: 2 });
    return { ok: true, svg };
  });
}

export async function revokeCheckInQr(db: Pick<Db, "transaction">, secret: string, bookingId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(booking)
      .set({ qrVersion: sql`${booking.qrVersion} + 1` })
      .where(eq(booking.id, bookingId))
      .returning({ version: booking.qrVersion });
    if (!row) return;
    await tx
      .update(booking)
      .set({ qrTokenHash: sha256(tokenFor(secret, bookingId, row.version)) })
      .where(eq(booking.id, bookingId));
  });
}

export async function resolveCheckInToken(db: Db, token: string) {
  if (!TOKEN_SHAPE.test(token)) return undefined;
  const [row] = await db
    .select({ bookingId: booking.id, customerId: booking.customerId })
    .from(booking)
    .where(and(eq(booking.qrTokenHash, sha256(token)), eq(booking.status, "confirmed")));
  return row;
}
