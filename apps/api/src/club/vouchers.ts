import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, gt, lte, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import QRCode from "qrcode";
import type { z } from "zod";
import { clubPastVouchersRoute, clubVouchersRoute, HISTORY_PAGE } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { keyed, sha256 } from "../auth/tokens.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { company, reward, service, voucher } from "../db/schema/index.js";
import { badCursor, decodeCursor, micros, olderThan, pageOf, UUID } from "../http/cursor.js";
import type { After } from "../http/cursor.js";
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

// the same two tests as SQL, for reading only the open or only the closed ones
export const usableAt = (now: Date) => and(eq(voucher.status, "active"), gt(voucher.expiresAt, now));
export const notUsable = (now: Date) => or(ne(voucher.status, "active"), lte(voucher.expiresAt, now));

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
    .select({
      v: voucher,
      at: micros(voucher.expiresAt),
      rewardName: reward.name,
      company: companyRef,
      serviceName: service.name,
    })
    .from(voucher)
    .innerJoin(company, eq(company.id, voucher.companyId))
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .leftJoin(service, eq(service.id, coveredService))
    .where(where);

type Row = Awaited<ReturnType<typeof selectVouchers>>[number];

// used, expired and cancelled, latest expiry first, a page at a time
async function pastPage(db: Reader, secret: string, customerId: string, now: Date, after: After) {
  const rows = await selectVouchers(
    db,
    and(eq(voucher.customerId, customerId), notUsable(now), olderThan(voucher.expiresAt, voucher.id, after)),
  )
    .orderBy(desc(voucher.expiresAt), desc(voucher.id))
    .limit(HISTORY_PAGE + 1);
  const { page, nextCursor } = pageOf(rows, HISTORY_PAGE, (r) => [r.at, r.v.id]);
  return { vouchers: await Promise.all(page.map((r) => voucherView(r, secret, now))), nextCursor };
}

// usable ones first, soonest expiry first, then the latest of the rest
async function wallet(db: Reader, secret: string, customerId: string, now: Date) {
  const open = await selectVouchers(db, and(eq(voucher.customerId, customerId), usableAt(now))).orderBy(
    asc(voucher.expiresAt),
    asc(voucher.id),
  );
  const past = await pastPage(db, secret, customerId, now, undefined);
  return {
    vouchers: [...(await Promise.all(open.map((r) => voucherView(r, secret, now)))), ...past.vouchers],
    pastNextCursor: past.nextCursor,
  };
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
    c.json(await wallet(db, config.authSecret, memberCustomerId(c), await clock.now()), 200),
  );

  app.openapi(clubPastVouchersRoute, async (c) => {
    const { cursor } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);
    return c.json(await pastPage(db, config.authSecret, memberCustomerId(c), await clock.now(), after), 200);
  });
}
