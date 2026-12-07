import type { Db } from "../db/client.js";
import { numberSettings } from "../settings.js";
import { tierDiscountSen } from "../tier-discount.js";
import type { MenuItem } from "./menu.js";

export type DepositRule = { fixedSen: number; minBookingSen: number };

export async function depositRule(db: Pick<Db, "select">): Promise<DepositRule> {
  const s = await numberSettings(db, ["deposit.fixed_sen", "deposit.min_booking_sen"]);
  return { fixedSen: s["deposit.fixed_sen"], minBookingSen: s["deposit.min_booking_sen"] };
}

// an accepted Quotation's Deposit is a share of its total, to the sen
export const quotationDepositSen = (totalSen: number, pct: number) => Math.round((totalSen * pct) / 100);

// the Deposit threshold is measured after the Tier discount
export function totals(items: MenuItem[], tierDiscountPct: number, rule: DepositRule) {
  const totalSen = items.reduce((sum, i) => sum + i.priceSen, 0);
  const estimatedTotalSen = totalSen - tierDiscountSen(totalSen, tierDiscountPct);
  const depositSen = estimatedTotalSen >= rule.minBookingSen ? Math.min(rule.fixedSen, estimatedTotalSen) : 0;
  return { totalSen, tierDiscountPct, estimatedTotalSen, depositSen };
}
