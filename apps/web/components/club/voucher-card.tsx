"use client";

import { useId } from "react";
import { Chip } from "@heroui/react";
import { useLocale, useTranslations } from "next-intl";
import { panelCard } from "@/components/club/parts";
import { localName } from "@/lib/club";
import type { ClubVoucher } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatPrice } from "@/lib/format";

const STATUS_COLOR = { active: "accent", used: "default", expired: "default", cancelled: "default" } as const;

// one Voucher as the server describes it; the QR only comes while it can still be used
export function VoucherCard({ voucher }: { voucher: ClubVoucher }) {
  const t = useTranslations("club.vouchers");
  const locale = useLocale();
  const id = useId();
  const name = voucher.name ? localName(voucher.name, locale) : t("welcome");
  const covers =
    "valueSen" in voucher.covers
      ? t("worth", { amount: formatPrice(voucher.covers.valueSen, locale) })
      : t("coversService", { service: localName(voucher.covers.service.name, locale) });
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
      {voucher.status === "active" && (
        <p className="text-sm font-semibold">{t("expires", { date: formatMyt(voucher.expiresAt, locale, "date") })}</p>
      )}
      {voucher.status === "expired" && (
        <p className="text-sm text-muted">{t("expired", { date: formatMyt(voucher.expiresAt, locale, "date") })}</p>
      )}
      {voucher.qrSvg && (
        // eslint-disable-next-line @next/next/no-img-element -- an inline SVG from our own backend
        <img
          src={`data:image/svg+xml,${encodeURIComponent(voucher.qrSvg)}`}
          alt={t("qrAlt", { name })}
          className="mt-1 size-44 self-start rounded-md bg-white p-2"
        />
      )}
    </article>
  );
}
