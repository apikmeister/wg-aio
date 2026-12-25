"use client";

import { useId } from "react";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { PhoneLinks } from "@/components/phone-links";
import { localName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import type { SalesCustomer } from "@/lib/showroom";

// the limited view Sales gets of a buyer: no detailing history, Jobs or Points ledger
export function BuyerCard({ buyer }: { buyer: SalesCustomer }) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-2 rounded-[var(--radius)] border border-border bg-background p-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={id} className="wg-display text-lg font-semibold break-words">
          {buyer.name}
        </h3>
        <p className="text-sm break-words text-muted tabular-nums">{formatPhone(buyer.phone)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <PhoneLinks phone={buyer.phone} numberShown />
      </div>
      <p className="text-sm">
        {buyer.pointsDebt ? (
          <Chip size="sm" variant="soft" color="warning">
            {t("inDebt")}
          </Chip>
        ) : (
          t("spendable", { count: formatCount(buyer.spendablePoints, locale) })
        )}
      </p>
      {buyer.vouchers.length > 0 ? (
        <ul aria-label={t("buyerVouchers")} className="flex flex-col gap-1 text-sm">
          {buyer.vouchers.map((v) => (
            <li key={v.id} className="break-words">
              {t("voucherLine", {
                name: v.name ? localName(v.name, locale) : t("voucher"),
                value: formatRm(v.valueSen, locale),
                date: formatMyt(v.expiresAt, locale, "date"),
              })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">{t("noBuyerVouchers")}</p>
      )}
      {buyer.carsBought.length > 0 && (
        <p className="text-sm break-words text-muted">
          {t("carsBought", { cars: buyer.carsBought.map((c) => c.title).join(", ") })}
        </p>
      )}
    </section>
  );
}
