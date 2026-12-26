import { and, eq, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder, alias } from "drizzle-orm/pg-core";
import { can } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import { carSale, customer, job, refundRequest } from "../db/schema/index.js";

const visit = alias(job, "past_visit");
const pastRefund = alias(refundRequest, "past_refund");
const pastJob = alias(job, "past_refund_job");
const pastSale = alias(carSale, "past_refund_sale");

const past = (value: SQL, except?: AnyPgColumn) =>
  sql<number>`(${new QueryBuilder()
    .select({ value })
    .from(pastRefund)
    .leftJoin(pastJob, eq(pastJob.id, pastRefund.jobId))
    .leftJoin(pastSale, eq(pastSale.id, pastRefund.carSaleId))
    .where(
      and(
        eq(pastRefund.status, "approved"),
        or(eq(pastJob.customerId, customer.id), eq(pastSale.buyerCustomerId, customer.id)),
        except && ne(pastRefund.id, except),
      ),
    )})`;

// for a select that joins the Customer; except leaves out the Refund Request being read
export const factColumns = (except?: AnyPgColumn) => ({
  tier: customer.tier,
  visits: sql<number>`(${new QueryBuilder()
    .select({ n: sql`count(*)::int` })
    .from(visit)
    .where(and(eq(visit.customerId, customer.id), eq(visit.step, "collected")))})`,
  refundCount: past(sql`count(*)::int`, except),
  refundSen: past(sql`coalesce(sum(${pastRefund.amountSen}), 0)::int`, except),
});

type Facts = { tier: (typeof customer.$inferSelect)["tier"]; visits: number; refundCount: number; refundSen: number };

// only for a role that may open the whole profile
export function factsFor(actor: Actor, f: Facts) {
  const seen = can(actor, "customer.view", {});
  if (!seen.ok || seen.view !== "full") return null;
  return { tier: f.tier, visits: f.visits, refunds: { count: f.refundCount, sen: f.refundSen } };
}
