"use client";

import { useId } from "react";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { panelCard } from "@/components/club/parts";
import { QrImage } from "@/components/club/qr-image";
import { DETAILING_COMPANY, localName } from "@/lib/club";
import type { ClubVoucher } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatPrice } from "@/lib/format";

const STATUS_COLOR = { active: "accent", used: "default", expired: "default", cancelled: "default" } as const;

// an amount off, or the one Service it covers
export function useVoucherValue() {
  const locale = useLocale();
  return (c: ClubVoucher["covers"]) =>
    "valueSen" in c ? formatPrice(c.valueSen, locale) : localName(c.service.name, locale);
}

// one Voucher as the server describes it; the QR only comes while it can still be used
export function VoucherCard({ voucher }: { voucher: ClubVoucher }) {
  const t = useTranslations("club.vouchers");
  const locale = useLocale();
  const id = useId();
  const c = voucher.covers;
  const value = useVoucherValue()(c);
  const covers = "valueSen" in c ? t("worth", { amount: value }) : t("coversService", { service: value });
  const name =
    voucher.kind === "welcome_ceramic"
      ? t("welcome")
      : voucher.name
        ? localName(voucher.name, locale)
        : "service" in c
          ? value
          : covers;
  const usable = voucher.status === "active";

  return (
    <article
      aria-labelledby={id}
      className={`${panelCard} border ${usable ? "border-border" : "border-dashed border-border"}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h3 id={id} className={`wg-display font-semibold break-words ${usable ? "" : "text-muted"}`}>
          {name}
        </h3>
        <Chip size="sm" variant="soft" color={STATUS_COLOR[voucher.status]} className="shrink-0">
          {t(`status.${voucher.status}`)}
        </Chip>
      </div>
      <p className="text-sm">{covers}</p>
      <p className="text-sm text-muted">{t("usedAt", { company: voucher.company.name })}</p>
      {usable && (
        <p className="text-sm font-semibold">{t("expires", { date: formatMyt(voucher.expiresAt, locale, "date") })}</p>
      )}
      {voucher.status === "expired" && (
        <p className="text-sm text-muted">{t("expired", { date: formatMyt(voucher.expiresAt, locale, "date") })}</p>
      )}
      {voucher.qrSvg && (
        <>
          <QrImage svg={voucher.qrSvg} alt={t("qrAlt", { name })} className="mt-1 size-44 self-start p-2" />
          <p className="text-sm text-muted">
            {t(voucher.company.code === DETAILING_COMPANY ? "howToUse" : "howToUseCars", {
              company: voucher.company.name,
            })}
          </p>
        </>
      )}
    </article>
  );
}
