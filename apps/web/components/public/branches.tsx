"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { ProblemState } from "@/components/problem-state";
import { CallLink, DirectionsLink, WhatsAppLink } from "@/components/public/place-links";
import { EmptyState } from "@/components/states";
import { localName } from "@/lib/club";
import { formatClockTime, formatWeekday, openingAt, weekRuns } from "@/lib/opening";
import type { Opening } from "@/lib/opening";
import type { ClockNow, Loaded, PublicBranch, PublicBranches } from "@/lib/public-site";

// information, not a step in a flow
export function BranchesSection({ branches, clock }: { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> }) {
  const t = useTranslations("public.branches");
  const router = useRouter();
  const id = useId();

  let body: ReactNode;
  if (branches.data === undefined) {
    body = <ProblemState error={branches.problem} onRetry={() => router.refresh()} />;
  } else if (branches.data.branches.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <>
        {clock.data === undefined && <ProblemState error={clock.problem} onRetry={() => router.refresh()} />}
        <div className="grid gap-3 sm:grid-cols-3">
          {branches.data.branches.map((b) => (
            <BranchCard key={b.id} branch={b} opening={clock.data ? openingAt(b, clock.data.now) : undefined} />
          ))}
        </div>
      </>
    );
  }

  return (
    <section id="branches" aria-labelledby={id} className="scroll-mt-16">
      <div className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-16 md:px-6">
        <h2 id={id} className="wg-display text-3xl font-semibold">
          {t("title")}
        </h2>
        {body}
      </div>
    </section>
  );
}

function BranchCard({ branch, opening }: { branch: PublicBranch; opening: Opening | undefined }) {
  const t = useTranslations("public.branches");
  const locale = useLocale();
  const id = useId();
  const time = (hhmm: string) => formatClockTime(hhmm, locale);
  const runs = weekRuns(branch.hours);
  const daily = runs.length === 1 && runs[0]!.opensAt && runs[0]!.closesAt;

  const status = () => {
    if (!opening) return t("closed");
    if (opening.open) return t("openNow");
    if (opening.inDays === 0) return t("opensToday", { time: time(opening.at) });
    if (opening.inDays === 1) return t("opensTomorrow", { time: time(opening.at) });
    return t("opensOn", { day: formatWeekday(opening.day, locale), time: time(opening.at) });
  };

  return (
    <article aria-labelledby={id} className="flex flex-col rounded-[var(--radius)] border border-border bg-surface p-5">
      <h3 id={id} className="wg-display text-xl font-semibold">
        {localName(branch.name, locale)}
      </h3>
      {opening !== undefined && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
          <span aria-hidden className={`size-1.5 rounded-full ${opening?.open ? "bg-success" : "bg-muted"}`} />
          {status()}
        </p>
      )}
      <p className="mt-3 text-sm text-pretty text-muted">{localName(branch.address, locale)}</p>
      <ul className="mt-1 text-sm text-muted">
        {runs.map((run) => {
          const days = daily
            ? t("daily")
            : run.first === run.last
              ? formatWeekday(run.first, locale)
              : `${formatWeekday(run.first, locale)}–${formatWeekday(run.last, locale)}`;
          const hours = run.opensAt && run.closesAt ? `${time(run.opensAt)}–${time(run.closesAt)}` : t("closed");
          return <li key={run.first}>{`${days} · ${hours}`}</li>;
        })}
      </ul>
      <p className="mt-3 text-sm">{t(branch.appointmentRecommended ? "appointment" : "walkIns")}</p>
      {!branch.doesFilm && <p className="text-sm">{t("noFilm")}</p>}
      <BranchLinks branch={branch} className="mt-auto pt-5" />
    </article>
  );
}

function BranchLinks({ branch, className = "" }: { branch: PublicBranch; className?: string }) {
  const t = useTranslations("public.branches");
  const locale = useLocale();
  const message = t("whatsappMessage", { branch: localName(branch.name, locale) });
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      <DirectionsLink address={branch.address.en} mapUrl={branch.mapUrl}>
        {t("directions")}
      </DirectionsLink>
      <CallLink phone={branch.phone}>{t("call")}</CallLink>
      <WhatsAppLink phone={branch.phone} text={message}>
        {t("whatsapp")}
      </WhatsAppLink>
    </div>
  );
}
