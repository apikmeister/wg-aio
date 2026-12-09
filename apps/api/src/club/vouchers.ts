import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import QRCode from "qrcode";
import type { z } from "zod";
import { clubVouchersRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { keyed, sha256 } from "../auth/tokens.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { company, reward, service, voucher } from "../db/schema/index.js";
import { memberCustomerId } from "./member.js";

type Reader = Pick<Db, "select">;
export type Text = z.infer<typeof Translated>;

export const companyRef = { id: company.id, code: company.code, name: company.displayName };

// a value Voucher, or one Service by name
export const coversView = (valueSen: number | null, svc: { id: string | null; name: unknown }) =>
  valueSen !== null ? { valueSen } : { service: { id: svc.id!, name: svc.name as Text } };

// worked out from the id whenever it's needed, so only its hash is ever stored
const tokenFor = (secret: string, voucherId: string) =>
  keyed(keyed(secret, "voucher-qr"), voucherId).toString("base64url");

export const voucherTokenHash = (secret: string, voucherId: string) => sha256(tokenFor(secret, voucherId));

type VoucherState = Pick<typeof voucher.$inferSelect, "status" | "expiresAt">;

export const usable = (v: VoucherState, now: Date) => v.status === "active" && v.expiresAt > now;

// an active one past its expiry reads as expired before the daily run marks it
export const shownStatus = (v: VoucherState, now: Date) =>
  v.status === "active" && !usable(v, now) ? ("expired" as const) : v.status;

// a Voucher is cancelled at the actor's own counter; the Owner has none
export const counterTarget = (actor: { branchId: string | null }, customerId: string) => ({
  customerId,
  ...(actor.branchId ? { branchId: actor.branchId } : {}),
});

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
async function wallet(db: Reader, secret: string, customerId: string, now: Date) {
  const rows = await selectVouchers(db, eq(voucher.customerId, customerId));
  const open = rows.filter((r) => usable(r.v, now)).sort(byExpiry);
  const closed = rows.filter((r) => !usable(r.v, now)).sort((a, b) => byExpiry(b, a));
  return Promise.all([...open, ...closed].map((r) => voucherView(r, secret, now)));
}

export async function voucherView({ v, rewardName, company: c, serviceName }: Row, secret: string, now: Date) {
  const covers = v.covers as { valueSen?: number; serviceId?: string };
  const open = usable(v, now);
  return {
    id: v.id,
    kind: v.kind,
    status: shownStatus(v, now),
    name: (rewardName ?? null) as Text | null,
    company: c,
    covers: coversView(covers.valueSen ?? null, { id: covers.serviceId ?? null, name: serviceName }),
    pointsSpent: v.pointsSpent,
    expiresAt: v.expiresAt.toISOString(),
    qrSvg: open
      ? await QRCode.toString(tokenFor(secret, v.id), { type: "svg", errorCorrectionLevel: "M", margin: 2 })
      : null,
  };
}

export function walletRoutes(app: OpenAPIHono<AppEnv>, config: Config, { db, clock }: Deps) {
  app.openapi(clubVouchersRoute, async (c) =>
    c.json({ vouchers: await wallet(db, config.authSecret, memberCustomerId(c), await clock.now()) }, 200),
  );
}
