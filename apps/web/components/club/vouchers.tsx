"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Section } from "@/components/club/parts";
import { OlderFooter, useOlderPages } from "@/components/load-older";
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
        <Wallet vouchers={vouchers.data.vouchers} pastNextCursor={vouchers.data.pastNextCursor} />
      ) : (
        <QueryState
          query={vouchers}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-64", "h-28"]} />}
        />
      )}
    </>
  );
}

function Wallet({ vouchers, pastNextCursor }: { vouchers: ClubVoucher[]; pastNextCursor: string | null }) {
  const t = useTranslations("club.vouchers");
  const older = useOlderPages(
    VOUCHERS_KEY,
    pastNextCursor,
    (cursor) => dataOrThrow(api.GET("/api/club/vouchers/past", { params: { query: { cursor } } })),
    (page) => page.vouchers as ClubVoucher[],
  );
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
  const past = [...vouchers.filter((v) => v.status !== "active"), ...older.items];
  return (
    <>
      {usable.length > 0 && <VoucherList title={t("usable")} vouchers={usable} />}
      {past.length > 0 && (
        <VoucherList title={t("past")} vouchers={past}>
          <OlderFooter shown={past.length} older={older} label={t("olderPast")} />
        </VoucherList>
      )}
    </>
  );
}

function VoucherList({ title, vouchers, children }: { title: string; vouchers: ClubVoucher[]; children?: ReactNode }) {
  return (
    <Section title={title}>
      <ul className="flex flex-col gap-3">
        {vouchers.map((v) => (
          <li key={v.id}>
            <VoucherCard voucher={v} />
          </li>
        ))}
      </ul>
      {children}
    </Section>
  );
}
