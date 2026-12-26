import type { Context } from "hono";
import { and, asc, desc, eq, gt, inArray, notInArray, or, sql } from "drizzle-orm";
import type { z } from "zod";
import type { RequestedService as RequestedServiceSchema } from "@wg/contract";
import type { AppEnv } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import {
  booking,
  branchService,
  login,
  quotation,
  quotationLine,
  quotationRequest,
  service,
} from "../db/schema/index.js";
import { quotationDepositSen } from "../bookings/pricing.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { DAY } from "../time.js";

type Reader = Pick<Db, "select">;
type Writer = Pick<Db, "select" | "insert">;
type Row = typeof quotation.$inferSelect;
type Owner = { branchId: string; customerId: string };
type LineText = { en: string; ms?: string | undefined; "zh-CN"?: string | undefined };
export type LineInput = { description: string | LineText; serviceId?: string | undefined; priceSen: number };

const VALID_DAYS = 14;

// own Branch only, and never for the actor's own linked Customer
export function mayManage(c: Context<AppEnv>, target: Owner) {
  const { actor } = c.get("auth");
  return !!actor && can(actor, "quotation.manage", { branchId: target.branchId, customerId: target.customerId }).ok;
}

// another Branch's record looks the same as a missing one
export function manageRefusal(c: Context<AppEnv>, target: Owner | undefined) {
  const { actor } = c.get("auth");
  if (!actor || !holdsPermission(actor, "quotation.manage")) return problem(c, 403, "forbidden");
  if (!target || !can(actor, "quotation.manage", { branchId: target.branchId }).ok) {
    return problem(c, 404, "not-found");
  }
  return mayManage(c, target) ? undefined : problem(c, 403, "forbidden");
}

// a live hold or a Booking already made from this Quotation
export const takenUp = (quotationId: string, now: Date) =>
  and(
    eq(booking.quotationId, quotationId),
    or(
      and(eq(booking.status, "tentative"), gt(booking.holdExpiresAt, now)),
      inArray(booking.status, ["confirmed", "checked_in"]),
    ),
  );

// an issued Quotation past its expiry reads as expired before run-due gets to it
export const statusAt = (q: Pick<Row, "status" | "expiresAt">, now: Date) =>
  q.status === "issued" && q.expiresAt <= now ? ("expired" as const) : q.status;

export const isOpen = (q: Pick<Row, "status" | "expiresAt">, now: Date) => statusAt(q, now) === "issued";

export async function depositFor(db: Reader, totalSen: number) {
  const { "deposit.quotation_pct": pct } = await numberSettings(db, ["deposit.quotation_pct"]);
  return quotationDepositSen(totalSen, pct);
}

export type RequestedService = z.infer<typeof RequestedServiceSchema>;

const requestedColumns = {
  id: service.id,
  code: service.code,
  name: sql<RequestedService["name"]>`${service.name}`,
};

// a Quotation-priced Service the Branch offers, or nothing
export async function requestableService(db: Reader, serviceId: string, branchId: string) {
  const [found] = await db
    .select(requestedColumns)
    .from(service)
    .innerJoin(branchService, and(eq(branchService.serviceId, service.id), eq(branchService.branchId, branchId)))
    .where(and(eq(service.id, serviceId), eq(service.pricing, "quotation")));
  return found ?? null;
}

// looks up the Service each request is for
export async function requestedServices(db: Reader, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  const rows = wanted.length ? await db.select(requestedColumns).from(service).where(inArray(service.id, wanted)) : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return (id: string | null) => (id && byId.get(id)) || null;
}

// a line may name a Service, but only one priced by Quotation
export async function linesPriceable(db: Reader, lines: LineInput[]) {
  const ids = [...new Set(lines.flatMap((l) => (l.serviceId ? [l.serviceId] : [])))];
  if (ids.length === 0) return true;
  const found = await db
    .select({ id: service.id })
    .from(service)
    .where(and(inArray(service.id, ids), eq(service.pricing, "quotation")));
  return found.length === ids.length;
}

type NewQuotation = {
  requestId: string;
  revision: number;
  replacesQuotationId: string | null;
  issuedByLoginId: string;
  lines: LineInput[];
  daysNeeded: number;
  now: Date;
};

export async function insertQuotation(tx: Writer, q: NewQuotation) {
  const [row] = await tx
    .insert(quotation)
    .values({
      requestId: q.requestId,
      revision: q.revision,
      replacesQuotationId: q.replacesQuotationId,
      issuedByLoginId: q.issuedByLoginId,
      totalSen: q.lines.reduce((sum, l) => sum + l.priceSen, 0),
      daysNeeded: q.daysNeeded,
      expiresAt: new Date(q.now.getTime() + VALID_DAYS * DAY),
      status: "issued",
    })
    .returning();
  await tx.insert(quotationLine).values(
    q.lines.map((l) => ({
      quotationId: row!.id,
      description: typeof l.description === "string" ? { en: l.description } : l.description,
      serviceId: l.serviceId ?? null,
      priceSen: l.priceSen,
    })),
  );
  return row!;
}

export async function quotationView(db: Reader, id: string, now: Date) {
  const [found] = await db
    .select({ q: quotation, branchId: quotationRequest.branchId, issuedBy: login.staffDisplayName })
    .from(quotation)
    .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
    .leftJoin(login, eq(login.id, quotation.issuedByLoginId))
    .where(eq(quotation.id, id));
  if (!found) return undefined;
  const { q } = found;
  const lines = await db
    .select()
    .from(quotationLine)
    .where(eq(quotationLine.quotationId, id))
    .orderBy(asc(quotationLine.id));
  const made = q.status === "accepted" ? (await bookingsMade(db, [id])).get(id) : undefined;
  return {
    id: q.id,
    requestId: q.requestId,
    branchId: found.branchId,
    revision: q.revision,
    replacesQuotationId: q.replacesQuotationId,
    status: statusAt(q, now),
    lines: lines.map((l) => ({
      id: l.id,
      description: l.description as { en: string },
      serviceId: l.serviceId,
      priceSen: l.priceSen,
    })),
    totalSen: q.totalSen,
    depositSen: await depositFor(db, q.totalSen),
    daysNeeded: q.daysNeeded,
    expiresAt: q.expiresAt.toISOString(),
    issuedBy: { displayName: found.issuedBy ?? "" },
    bookingId: made?.id ?? null,
  };
}

// the Booking whose Deposit accepted each Quotation
export async function bookingsMade(db: Reader, quotationIds: string[]) {
  const made = new Map<string, { id: string; code: string }>();
  if (quotationIds.length === 0) return made;
  const rows = await db
    .select({ id: booking.id, code: booking.code, quotationId: booking.quotationId })
    .from(booking)
    .where(and(inArray(booking.quotationId, quotationIds), notInArray(booking.status, ["tentative", "released"])))
    .orderBy(asc(booking.createdAt));
  for (const { quotationId, ...b } of rows) made.set(quotationId!, b);
  return made;
}

export type QuotationSummary = ReturnType<typeof summary>;

export async function latestQuotations(db: Reader, requestIds: string[], now: Date) {
  if (requestIds.length === 0) return new Map<string, QuotationSummary>();
  const rows = await db
    .select()
    .from(quotation)
    .where(inArray(quotation.requestId, requestIds))
    .orderBy(desc(quotation.revision));
  const latest = new Map<string, QuotationSummary>();
  for (const q of rows) if (!latest.has(q.requestId)) latest.set(q.requestId, summary(q, now));
  return latest;
}

const summary = (q: Row, now: Date) => ({
  id: q.id,
  revision: q.revision,
  status: statusAt(q, now),
  totalSen: q.totalSen,
  expiresAt: q.expiresAt.toISOString(),
});
