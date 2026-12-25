import { useLocale, useTranslations } from "next-intl";
import { localName } from "@/lib/club";
import { formatPrice } from "@/lib/format";
import type { CatalogueService } from "@/lib/public-site";

export function QuotationList({
  services,
  onQuotation,
}: {
  services: CatalogueService[];
  onQuotation: (code: string) => void;
}) {
  const t = useTranslations("public.prices");
  const locale = useLocale();
  return (
    <ul className="border-t border-border">
      {services.map((s) => (
        <li key={s.id} className="group">
          <button
            type="button"
            onClick={() => onQuotation(s.code)}
            className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 border-b border-border py-4 group-last:border-b-0 text-left text-sm transition-colors hover:bg-foreground/[0.03]"
          >
            <span className="min-w-0 flex-1 font-medium">{localName(s.name, locale)}</span>
            {/* the price and its link wrap together, so a long line never splits them */}
            <span className="ms-auto flex items-center gap-x-4">
              {typeof s.fromSen === "number" ? (
                <span className="wg-display text-muted tabular-nums">
                  {t("from", { price: formatPrice(s.fromSen, locale) })}
                </span>
              ) : (
                <span className="text-muted">{t("onPhotos")}</span>
              )}
              <span className="font-medium underline underline-offset-4">{t("getQuote")}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
