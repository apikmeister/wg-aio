"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Button } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Section, heroCard, panelCard } from "@/components/club/parts";
import { VoucherCard } from "@/components/club/voucher-card";
import { Panel } from "@/components/jobs/panel";
import { QueryState, ScreenProblem } from "@/components/problem-state";
import { CardsSkeleton, EmptyState } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName, REWARDS_KEY, VOUCHERS_KEY } from "@/lib/club";
import type { ClubReward, ClubRewards } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

const redeemReward = (id: string) =>
  dataOrThrow(api.POST("/api/club/rewards/{id}/redeem", { params: { path: { id } } }));
type RewardRedeemed = Awaited<ReturnType<typeof redeemReward>>;

export function RewardsScreen() {
  const t = useTranslations("club.rewards");
  const tStates = useTranslations("states");
  const queryClient = useQueryClient();
  const rewards = useQuery({ queryKey: REWARDS_KEY, queryFn: () => dataOrThrow(api.GET("/api/club/rewards")) });
  // the Reward whose notice is open, waiting for a yes
  const [picked, setPicked] = useState<string | null>(null);
  const redeem = useMutation({
    mutationFn: redeemReward,
    onSuccess: () => {
      setPicked(null);
      void queryClient.invalidateQueries({ queryKey: REWARDS_KEY });
      void queryClient.invalidateQueries({ queryKey: VOUCHERS_KEY });
    },
    // the Points moved since the page loaded, so show where they stand now
    onError: () => void queryClient.invalidateQueries({ queryKey: REWARDS_KEY }),
  });

  const flow: RedeemFlow = {
    picked,
    pick: (id) => {
      redeem.reset();
      setPicked(id);
    },
    cancel: () => setPicked(null),
    confirm: (id) => redeem.mutate(id),
    pending: redeem.isPending,
    error: redeem.error,
    done: redeem.data && redeem.variables ? { rewardId: redeem.variables, result: redeem.data } : null,
  };

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {rewards.data ? (
        <Catalogue data={rewards.data} flow={flow} />
      ) : (
        <QueryState
          query={rewards}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-32", "h-40", "h-40"]} />}
        />
      )}
    </>
  );
}

type RedeemFlow = {
  picked: string | null;
  pick: (id: string) => void;
  cancel: () => void;
  confirm: (id: string) => void;
  pending: boolean;
  error: unknown;
  done: { rewardId: string; result: RewardRedeemed } | null;
};

// one section per Company, keeping the server's cheapest-first order inside each
function byCompany(rewards: ClubReward[]) {
  const groups = new Map<string, { company: ClubReward["company"]; rewards: ClubReward[] }>();
  for (const r of rewards) {
    const group = groups.get(r.company.id) ?? { company: r.company, rewards: [] };
    group.rewards.push(r);
    groups.set(r.company.id, group);
  }
  return [...groups.values()];
}

function Spendable({ data }: { data: ClubRewards }) {
  const t = useTranslations("club.rewards");
  const locale = useLocale();
  const id = useId();
  return (
    <section aria-labelledby={id} className={`${heroCard} border border-border`}>
      <h2 id={id} className="text-sm font-semibold text-muted">
        {t("spendable")}
      </h2>
      <p className="wg-display text-4xl font-bold tabular-nums">{formatCount(data.spendable, locale)}</p>
      <SoonestExpiry />
      <Link href="/vouchers" className={`${buttonVariants({ variant: "secondary", size: "sm" })} self-start`}>
        {t("wallet")}
      </Link>
    </section>
  );
}

// the same line as on Home, from the same read
function SoonestExpiry() {
  const t = useTranslations("club.home");
  const locale = useLocale();
  const home = useQuery({ queryKey: ["club", "home"], queryFn: () => dataOrThrow(api.GET("/api/club/home")) });
  const expiry = home.data?.points.soonestExpiry;
  if (!expiry) return null;
  return (
    <p className="text-sm font-semibold">
      {t("expiring", {
        points: formatCount(expiry.points, locale),
        date: formatMyt(expiry.expiresAt, locale, "date"),
      })}
    </p>
  );
}

function Debt({ data }: { data: ClubRewards }) {
  const t = useTranslations("club.rewards");
  const locale = useLocale();
  if (data.debt === 0) return null;
  return (
    <Panel title={t("debtTitle")} tone="danger" live={false}>
      <p className="text-sm">{t("debt", { points: formatCount(data.debt, locale) })}</p>
    </Panel>
  );
}

function Catalogue({ data, flow }: { data: ClubRewards; flow: RedeemFlow }) {
  const t = useTranslations("club.rewards");
  return (
    <>
      <Spendable data={data} />
      <Debt data={data} />
      {data.rewards.length === 0 && <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />}
      {byCompany(data.rewards).map(({ company, rewards }) => (
        <Section key={company.id} title={company.name}>
          <ul className="flex flex-col gap-3">
            {rewards.map((r) => (
              <li key={r.id} className="flex flex-col gap-3">
                <RewardCard reward={r} data={data} flow={flow} />
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}

function RewardCard({ reward, data, flow }: { reward: ClubReward; data: ClubRewards; flow: RedeemFlow }) {
  const t = useTranslations("club.rewards");
  const locale = useLocale();
  const id = useId();
  const confirming = flow.picked === reward.id;
  const done = flow.done?.rewardId === reward.id ? flow.done.result : null;
  return (
    <>
      <article aria-labelledby={id} className={`${panelCard} border border-border`}>
        <h3 id={id} className="wg-display font-semibold break-words">
          {localName(reward.name, locale)}
        </h3>
        <p className="text-sm text-muted">{localName(reward.description, locale)}</p>
        <p className="wg-display font-bold tabular-nums">
          {t("cost", { points: formatCount(reward.pointsCost, locale) })}
        </p>
        {reward.pointsShort > 0 ? (
          <p className="text-sm text-muted">{t("short", { points: formatCount(reward.pointsShort, locale) })}</p>
        ) : (
          reward.canGet &&
          !confirming &&
          !done && (
            <Button variant="primary" size="sm" className="self-start" onPress={() => flow.pick(reward.id)}>
              {t("get")}
            </Button>
          )
        )}
      </article>
      {confirming && (
        <Panel title={t("confirmTitle")} tone="warning">
          <p className="font-semibold">{localName(data.notice, locale)}</p>
          <p className="text-sm text-muted">
            {t("confirmBody", { points: formatCount(reward.pointsCost, locale), months: data.voucherMonths })}
          </p>
          <ScreenProblem messages="club.rewards" error={flow.error} />
          <div className="flex flex-wrap gap-2">
            {reward.canGet && (
              <Button variant="primary" isPending={flow.pending} onPress={() => flow.confirm(reward.id)}>
                {t("confirm", { points: formatCount(reward.pointsCost, locale) })}
              </Button>
            )}
            <Button variant="secondary" isDisabled={flow.pending} onPress={flow.cancel}>
              {t("keep")}
            </Button>
          </div>
        </Panel>
      )}
      {done && (
        <Panel title={t("doneTitle")} tone="good">
          <VoucherCard voucher={done.voucher} />
          <p className="text-sm">{t("left", { points: formatCount(done.spendable, locale) })}</p>
          <Link href="/vouchers" className={`${buttonVariants({ variant: "secondary", size: "sm" })} self-start`}>
            {t("seeWallet")}
          </Link>
        </Panel>
      )}
    </>
  );
}
