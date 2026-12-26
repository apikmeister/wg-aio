"use client";

import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Fact, Facts } from "@/components/facts";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { RaiseRefund, offersRefund } from "@/components/refunds/raise-refund";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatRm } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { MY_SALES_KEY, lookupBuyer } from "@/lib/showroom";
import type { MySale } from "@/lib/showroom";
import { BuyerCard } from "./buyer-card";

export function MySalesScreen() {
  const t = useTranslations("showroom.mySales");
  const sales = useQuery({
    queryKey: MY_SALES_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/showroom/my-sales")),
  });

  let body;
  if (!sales.data) {
    body = <QueryState query={sales} rows={3} />;
  } else if (sales.data.sales.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <ul aria-label={t("title")} className="flex flex-col gap-3">
        {sales.data.sales.map((s) => (
          <li key={s.id}>
            <SaleCard sale={s} />
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="flex w-full max-w-5xl flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="text-sm text-muted">{t("lead")}</p>
      </div>
      {body}
    </div>
  );
}

function SaleCard({ sale }: { sale: MySale }) {
  const t = useTranslations("showroom.mySales");
  const locale = useLocale();
  const queryClient = useQueryClient();
  // each look is audited, so only on asking
  const buyer = useMutation({ mutationFn: () => lookupBuyer(sale.buyer.phone) });
  return (
    <article
      aria-labelledby={`sale-${sale.id}`}
      className="flex min-w-0 flex-col gap-3 rounded-[var(--radius)] border border-border bg-surface p-4"
    >
      <h2 id={`sale-${sale.id}`} className="wg-display text-lg font-semibold break-words">
        {sale.car.title}
      </h2>
      <Facts>
        <Fact label={t("sold")}>{formatMyt(sale.soldAt, locale)}</Fact>
        <Fact label={t("buyer")}>{`${sale.buyer.name} · ${formatPhone(sale.buyer.phone)}`}</Fact>
        <Fact label={t("net")}>{formatRm(sale.netSen, locale)}</Fact>
        <Fact label={t("pointsGiven")}>{formatCount(sale.pointsGiven, locale)}</Fact>
      </Facts>
      {buyer.data?.status === "found" ? (
        <BuyerCard buyer={buyer.data.customer} />
      ) : buyer.data ? (
        <p className="text-sm text-muted">{t("buyerGone")}</p>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          className="self-start"
          isPending={buyer.isPending}
          onPress={() => buyer.mutate()}
        >
          {t("viewBuyer")}
        </Button>
      )}
      <ScreenProblem messages="showroom.mySales" error={buyer.error} />
      {offersRefund(sale.refund) && (
        <div className="border-t border-separator pt-3">
          <RaiseRefund
            quiet
            on={{ carSaleId: sale.id }}
            state={sale.refund}
            onRaised={() => queryClient.invalidateQueries({ queryKey: MY_SALES_KEY })}
          />
        </div>
      )}
    </article>
  );
}
