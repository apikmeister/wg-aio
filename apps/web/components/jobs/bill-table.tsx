"use client";

import { useLocale, useTranslations } from "next-intl";
import { localName } from "@/lib/club";
import { formatCount, formatRm } from "@/lib/format";
import { lineName } from "@/lib/jobs";
import type { JobBill } from "@/lib/jobs";

export function BillTable({ bill, title }: { bill: JobBill; title: string }) {
  const t = useTranslations("bill");
  const tTiers = useTranslations("club.tiers");
  const locale = useLocale();
  const voucher = bill.voucherUsed ?? bill.chosen.voucher;
  const voucherName = voucher && bill.vouchers.find((v) => v.id === voucher.id)?.name;
  const points = bill.pointsSpent
    ? { count: bill.pointsSpent, sen: bill.pointsSpentValueSen }
    : { count: bill.chosen.points, sen: bill.chosen.pointsValueSen };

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
  if (voucher)
    rows.push({ label: voucherName ? localName(voucherName, locale) : t("voucher"), sen: -voucher.valueSen });
  if (points.count > 0)
    rows.push({ label: t("points", { count: formatCount(points.count, locale) }), sen: -points.sen });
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
            {formatRm(bill.chosen.amountDueSen, locale)}
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
