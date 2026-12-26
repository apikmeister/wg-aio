"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Section } from "@/components/club/parts";
import { VoucherCard } from "@/components/club/voucher-card";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { VOUCHERS_KEY } from "@/lib/club";
import type { ClubVoucher } from "@/lib/club";

export function VouchersScreen() {
  const t = useTranslations("club.vouchers");
  const tStates = useTranslations("states");
  const vouchers = useQuery({ queryKey: VOUCHERS_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/vouchers")) });

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {vouchers.data ? (
        <Wallet vouchers={vouchers.data.vouchers} />
      ) : (
        <QueryState
          query={vouchers}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-28"]} />}
        />
      )}
    </>
  );
}

function Wallet({ vouchers }: { vouchers: ClubVoucher[] }) {
  const t = useTranslations("club.vouchers");
  if (vouchers.length === 0) {
    return (
      <EmptyState
        title={t("emptyTitle")}
        body={t("emptyBody")}
        action={
          <Link href="/rewards" className={buttonVariants({ variant: "primary", size: "sm" })}>
            {t("seeRewards")}
          </Link>
        }
      />
    );
  }
  const usable = vouchers.filter((v) => v.status === "active");
  const past = vouchers.filter((v) => v.status !== "active");
  return (
    <>
      {usable.length > 0 ? (
        <VoucherList title={t("usable")} vouchers={usable} />
      ) : (
        <Section title={t("usable")}>
          <div className="flex flex-col items-start gap-2 rounded-[var(--radius)] border border-dashed border-border bg-surface p-4">
            <p className="font-semibold">{t("noneUsableTitle")}</p>
            <p className="text-sm text-muted">{t("noneUsableBody")}</p>
            <Link href="/rewards" className={buttonVariants({ variant: "secondary", size: "sm" })}>
              {t("seeRewards")}
            </Link>
          </div>
        </Section>
      )}
      {past.length > 0 && <VoucherList title={t("past")} vouchers={past} />}
    </>
  );
}

function VoucherList({ title, vouchers }: { title: string; vouchers: ClubVoucher[] }) {
  return (
    <Section title={title}>
      <ul className="flex flex-col gap-3">
        {vouchers.map((v) => (
          <li key={v.id}>
            <VoucherCard voucher={v} />
          </li>
        ))}
      </ul>
    </Section>
  );
}
