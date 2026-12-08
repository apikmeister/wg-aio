import { and, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import QRCode from "qrcode";
import type { z } from "zod";
import type { CompanyRef, Translated } from "@wg/contract";
import { keyed, sha256 } from "../auth/tokens.js";
import type { Db } from "../db/client.js";
import { company, reward, service, voucher } from "../db/schema/index.js";

type Reader = Pick<Db, "select">;
export type Text = z.infer<typeof Translated>;

export const companyRef = { id: company.id, code: company.code, name: company.displayName };
export const asCompanyRef = (row: { id: string; code: string; name: string }) => row as z.infer<typeof CompanyRef>;

// a value Voucher, or one Service by name
export const coversView = (valueSen: number | null, svc: { id: string | null; name: unknown }) =>
  valueSen !== null ? { valueSen } : { service: { id: svc.id!, name: svc.name as Text } };

// worked out from the id whenever it's needed, so only its hash is ever stored
const tokenFor = (secret: string, voucherId: string) =>
  keyed(keyed(secret, "voucher-qr"), voucherId).toString("base64url");

export const voucherTokenHash = (secret: string, voucherId: string) => sha256(tokenFor(secret, voucherId));

export const usable = (v: Pick<typeof voucher.$inferSelect, "status" | "expiresAt">, now: Date) =>
  v.status === "active" && v.expiresAt > now;

const coveredService = sql`(${voucher.covers} ->> 'serviceId')::uuid`;

export const selectVouchers = (db: Reader, where: SQL | undefined) =>
  db
    .select({ v: voucher, rewardName: reward.name, company: companyRef, serviceName: service.name })
    .from(voucher)
    .innerJoin(company, eq(company.id, voucher.companyId))
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .leftJoin(service, eq(service.id, coveredService))
    .where(where);

type Row = Awaited<ReturnType<typeof selectVouchers>>[number];

const byExpiry = (a: Row, b: Row) => a.v.expiresAt.getTime() - b.v.expiresAt.getTime() || a.v.id.localeCompare(b.v.id);

// usable ones first, soonest expiry first, then the rest latest first
export async function wallet(db: Pick<Db, "select" | "update">, secret: string, customerId: string, now: Date) {
  const rows = await selectVouchers(db, eq(voucher.customerId, customerId));
  const open = rows.filter((r) => usable(r.v, now)).sort(byExpiry);
  const closed = rows.filter((r) => !usable(r.v, now)).sort((a, b) => byExpiry(b, a));
  // Vouchers given before the QR was drawn this way get its hash the first time they're shown
  for (const { v } of open) {
    const hash = voucherTokenHash(secret, v.id);
    if (!hash.equals(v.tokenHash)) {
      await db
        .update(voucher)
        .set({ tokenHash: hash })
        .where(and(eq(voucher.id, v.id), eq(voucher.status, "active")));
    }
  }
  return Promise.all([...open, ...closed].map((r) => voucherView(r, secret, now)));
}

export async function voucherView({ v, rewardName, company: c, serviceName }: Row, secret: string, now: Date) {
  const covers = v.covers as { valueSen?: number; serviceId?: string };
  const open = usable(v, now);
  return {
    id: v.id,
    kind: v.kind,
    status: v.status === "active" && !open ? ("expired" as const) : v.status,
    name: (rewardName ?? null) as Text | null,
    company: asCompanyRef(c),
    covers: coversView(covers.valueSen ?? null, { id: covers.serviceId ?? null, name: serviceName }),
    pointsSpent: v.pointsSpent,
    expiresAt: v.expiresAt.toISOString(),
    qrSvg: open
      ? await QRCode.toString(tokenFor(secret, v.id), { type: "svg", errorCorrectionLevel: "M", margin: 2 })
      : null,
  };
}
