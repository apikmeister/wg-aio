"use client";

import { useId } from "react";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { formatCount } from "@/lib/format";
import type { SalesCustomer } from "@/lib/showroom";

// the limited view Sales gets of a buyer: no detailing history, Jobs or Points ledger
export function BuyerCard({ buyer }: { buyer: SalesCustomer }) {
  const t = useTranslations("showroom.sell");
  const locale = useLocale();
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-1 rounded-[var(--radius)] border border-border bg-background p-4"
    >
      <h3 id={id} className="wg-display text-lg font-semibold break-words">
        {buyer.name}
      </h3>
      <p className="text-sm break-words text-muted">{buyer.phone}</p>
      <p className="text-sm">
        {buyer.pointsDebt ? (
          <Chip size="sm" variant="soft" color="warning">
            {t("inDebt")}
          </Chip>
        ) : (
          t("spendable", { count: formatCount(buyer.spendablePoints, locale) })
        )}
      </p>
      {buyer.carsBought.length > 0 && (
        <p className="text-sm break-words text-muted">
          {t("carsBought", { cars: buyer.carsBought.map((c) => c.title).join(", ") })}
        </p>
      )}
    </section>
  );
}
