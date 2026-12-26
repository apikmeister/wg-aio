"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { Button, Chip } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section, dividedList, heroCard } from "@/components/club/parts";
import { QueryState } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { REFERRAL_KEY } from "@/lib/club";
import type { ClubReferral } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount, formatSignedCount } from "@/lib/format";

export function ReferralScreen() {
  const t = useTranslations("club.referral");
  const tStates = useTranslations("states");
  const referral = useQuery({ queryKey: REFERRAL_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/referral")) });

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {referral.data ? (
        <Loaded referral={referral.data} />
      ) : (
        <QueryState
          query={referral}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-40", "h-24", "h-28"]} />}
        />
      )}
    </>
  );
}

function Loaded({ referral }: { referral: ClubReferral }) {
  const t = useTranslations("club.referral");
  const locale = useLocale();
  const earnedId = useId();
  return (
    <>
      <p className="text-sm text-muted">{t("lead")}</p>
      <ShareCard code={referral.code} link={referral.link} />
      {referral.referredBy && (
        <p className="text-sm">
          {referral.referredBy.name ? t("referredBy", { name: referral.referredBy.name }) : t("referredByUnnamed")}
        </p>
      )}
      {referral.joined.length === 0 ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <>
          <section aria-labelledby={earnedId} className={`${heroCard} border border-border`}>
            <h2 id={earnedId} className="text-sm font-semibold text-muted">
              {t("earned")}
            </h2>
            <p className="wg-display text-4xl font-bold tabular-nums">{formatCount(referral.pointsEarned, locale)}</p>
            <p className="text-xs text-muted">{t("earnedNote")}</p>
          </section>
          <Section title={t("joined")}>
            <ul aria-label={t("joined")} className={dividedList}>
              {referral.joined.map((r, i) => (
                <li key={i} className="flex items-start justify-between gap-3 p-4">
                  <div className="flex min-w-0 flex-col gap-1">
                    <p className="font-semibold break-words">{r.name ?? t("noName")}</p>
                    <p className="text-xs text-muted">
                      {t("joinedAt", { date: formatMyt(r.joinedAt, locale, "date") })}
                    </p>
                    <Chip size="sm" variant="soft" color={r.status === "rewarded" ? "success" : "default"}>
                      {t(`status.${r.status}`)}
                    </Chip>
                  </div>
                  {r.points !== 0 && (
                    <p className="shrink-0 text-sm font-semibold tabular-nums">
                      {t("rowPoints", { points: formatSignedCount(r.points, locale) })}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Section>
        </>
      )}
    </>
  );
}

// the code and link go out exactly as the server wrote them
function ShareCard({ code, link }: { code: string; link: string }) {
  const t = useTranslations("club.referral");
  const id = useId();
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  // the phone's own share sheet where there is one; false on the server so the first render matches
  const canShare = useSyncExternalStore(
    noSubscription,
    () => typeof navigator.share === "function",
    () => false,
  );
  const text = t("shareText", { code, link });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ text });
    } catch {
      // closed without sharing
    }
  };

  return (
    <section aria-labelledby={id} className={`${heroCard} border-2 border-accent`}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("code")}
      </h2>
      <p className="font-mono text-3xl font-bold tracking-[0.2em] break-all">{code}</p>
      <div className="flex flex-col gap-1">
        <p className="text-sm font-semibold">{t("link")}</p>
        <p className="font-mono text-sm break-all text-muted">{link}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canShare && (
          <Button variant="primary" size="sm" onPress={() => void share()}>
            {t("share")}
          </Button>
        )}
        <a
          href={whatsAppShare(text)}
          target="_blank"
          rel="noreferrer"
          className={buttonVariants({ variant: canShare ? "secondary" : "primary", size: "sm" })}
        >
          {t("whatsapp")}
        </a>
        <Button variant="secondary" size="sm" onPress={() => void copy()}>
          {t("copy")}
        </Button>
      </div>
      {copied && (
        <p role="status" className="text-sm">
          {t(copied === "yes" ? "copied" : "copyFailed")}
        </p>
      )}
    </section>
  );
}

const noSubscription = () => () => {};

// WhatsApp opens its own contact picker when no number is given
const whatsAppShare = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
