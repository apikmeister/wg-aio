"use client";

import { useId } from "react";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { marker } from "@/components/marker";
import { ProblemState } from "@/components/problem-state";
import { HomeSection } from "@/components/public/home-section";
import { PhotoSlot } from "@/components/public/photo-slot";
import { CallLink, DirectionsLink, WhatsAppLink } from "@/components/public/place-links";
import { EmptyState } from "@/components/states";
import { localName } from "@/lib/club";
import { formatClockTime, formatWeekday, openingAt, weekRuns } from "@/lib/opening";
import type { Opening } from "@/lib/opening";
import type { ClockNow, Loaded, PublicBranch, PublicBranches } from "@/lib/public-site";

// every Branch on one white card, beside a photo
export function BranchesSection({ branches, clock }: { branches: Loaded<PublicBranches>; clock: Loaded<ClockNow> }) {
  const t = useTranslations("public.branches");
  const router = useRouter();

  let body: ReactNode;
  if (branches.data === undefined) {
    body = <ProblemState error={branches.problem} onRetry={() => router.refresh()} />;
  } else if (branches.data.branches.length === 0) {
    body = <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />;
  } else {
    body = (
      <>
        {clock.data === undefined && <ProblemState error={clock.problem} onRetry={() => router.refresh()} />}
        <div className="grid gap-3 md:grid-cols-2">
          <PhotoSlot what={t("photo")} className="h-56 rounded-[22px] md:h-auto" />
          {/* yellow button text is too faint on white */}
          <div className="light wg-light divide-y divide-border rounded-[22px] bg-surface px-6 text-foreground [--accent-soft-foreground:var(--foreground)] md:px-8">
            {branches.data.branches.map((b) => (
              <BranchCard key={b.id} branch={b} opening={clock.data ? openingAt(b, clock.data.now) : undefined} />
            ))}
          </div>
        </div>
      </>
    );
  }

  return (
    <HomeSection id="branches" name={t("title")} title={t.rich("heading", marker)}>
      <div className="flex flex-col gap-3">{body}</div>
    </HomeSection>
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
    <article aria-labelledby={id} className="flex flex-col py-6 md:py-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 id={id} className="wg-display text-lg font-bold">
          {localName(branch.name, locale)}
        </h3>
        {opening !== undefined && (
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <span aria-hidden className={`size-1.5 rounded-full ${opening?.open ? "bg-success" : "bg-muted"}`} />
            {status()}
          </p>
        )}
      </div>
      <p className="mt-1.5 text-sm text-pretty">{localName(branch.address, locale)}</p>
      <ul className="mt-3 text-sm text-muted">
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
      <p className="mt-3 text-xs text-muted">{t(branch.appointmentRecommended ? "appointment" : "walkIns")}</p>
      {!branch.doesFilm && <p className="text-xs text-muted">{t("noFilm")}</p>}
      <BranchLinks branch={branch} />
    </article>
  );
}

function BranchLinks({ branch }: { branch: PublicBranch }) {
  const t = useTranslations("public.branches");
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <DirectionsLink address={branch.address.en} mapUrl={branch.mapUrl}>
        {t("directions")}
      </DirectionsLink>
      <CallLink phone={branch.phone}>{t("call")}</CallLink>
      <BranchWhatsApp branch={branch}>{t("whatsapp")}</BranchWhatsApp>
    </div>
  );
}

// a WhatsApp chat with the Branch, its first message written
export function BranchWhatsApp({
  branch,
  primary = false,
  children,
}: {
  branch: PublicBranch;
  primary?: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("public.branches");
  const message = t("whatsappMessage", { branch: localName(branch.name, useLocale()) });
  return (
    <WhatsAppLink phone={branch.phone} text={message} primary={primary}>
      {children}
    </WhatsAppLink>
  );
}
