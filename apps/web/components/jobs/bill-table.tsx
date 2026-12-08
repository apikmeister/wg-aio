"use client";

import { useLocale, useTranslations } from "next-intl";
import { formatCount, formatRm } from "@/lib/format";
import { lineName } from "@/lib/jobs";
import type { JobBill } from "@/lib/jobs";

// a Voucher and Points picked on screen; the server works the amount out again when it's paid
export type BillChoice = { voucher: { label: string; valueSen: number } | null; points: number };

export const NO_CHOICE: BillChoice = { voucher: null, points: 0 };

// what's left once the picked Voucher and Points come off the server's amount due, for showing only
export const dueAfter = (bill: JobBill, choice: BillChoice) =>
  bill.amountDueSen - (choice.voucher?.valueSen ?? 0) - choice.points * bill.pointsRule.senPerPoint;

// the bill in the order the server works it: Tier discount, Voucher, Points, then what's already paid
export function BillTable({ bill, title, choice = NO_CHOICE }: { bill: JobBill; title: string; choice?: BillChoice }) {
  const t = useTranslations("bill");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const points = bill.pointsSpent || choice.points;
  const voucher = bill.voucherUsed ? { label: t("voucher"), valueSen: bill.voucherUsed.valueSen } : choice.voucher;

  const rows: { label: string; sen: number }[] = [
    ...bill.lines.map((line) => ({ label: lineName(line, locale), sen: line.priceSen })),
  ];
  if (bill.tierDiscountSen > 0) {
    rows.push({
      label: t("tierDiscount", { tier: tTiers(bill.tier), pct: bill.tierDiscountPct }),
      sen: -bill.tierDiscountSen,
    });
    rows.push({ label: t("afterDiscount"), sen: bill.afterDiscountSen });
  }
  if (voucher) rows.push({ label: voucher.label, sen: -voucher.valueSen });
  if (points > 0) {
    rows.push({
      label: t("points", { count: formatCount(points, locale) }),
      sen: -points * bill.pointsRule.senPerPoint,
    });
  }
  if (bill.depositPaidSen > 0) rows.push({ label: t("deposit"), sen: -bill.depositPaidSen });
  if (bill.balancePaidSen > 0) rows.push({ label: t("paid"), sen: -bill.balancePaidSen });

  return (
    <table aria-label={title} className="w-full border-collapse text-sm">
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="border-b border-separator">
            <th scope="row" className="py-2 pr-3 text-left font-normal break-words">
              {row.label}
            </th>
            <td className="py-2 text-right whitespace-nowrap tabular-nums">{formatRm(row.sen, locale)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" className="pt-3 pr-3 text-left font-semibold">
            {t("due")}
          </th>
          <td className="wg-display pt-3 text-right text-lg font-bold whitespace-nowrap tabular-nums">
            {formatRm(Math.max(0, dueAfter(bill, choice)), locale)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
