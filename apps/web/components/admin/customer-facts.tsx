import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { Json } from "@/lib/club";
import { formatRm } from "@/lib/format";

type Refund = Json<"/api/admin/refund-requests", "get">["refunds"][number];

// who a request is for: a link to them, their Tier, how often they've come and what they've had back
export function CustomerHeading({ id, name, facts }: { id: string; name: string; facts: Refund["facts"] }) {
  const t = useTranslations("customerFacts");
  const tTier = useTranslations("dashboard.tiers");
  const locale = useLocale();
  const { count, sen } = facts?.refunds ?? { count: 0, sen: 0 };
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <h3 className="wg-display text-lg font-bold break-words">
        {facts ? (
          <Link
            href={`/customers/${id}`}
            className="underline decoration-border underline-offset-4 hover:decoration-foreground"
          >
            {name}
          </Link>
        ) : (
          name
        )}
      </h3>
      {facts && (
        <p className="text-sm text-muted">
          {[
            tTier(facts.tier),
            t("visits", { count: facts.visits }),
            count > 0 ? t("refunds", { count, amount: formatRm(sen, locale) }) : t("noRefunds"),
          ].join(" · ")}
        </p>
      )}
    </div>
  );
}
