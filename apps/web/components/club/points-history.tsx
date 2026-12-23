import { useId } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Section } from "@/components/club/parts";
import { EmptyState } from "@/components/states";
import type { ClubPoints } from "@/lib/club";
import { formatMyt, formatMytMonth } from "@/lib/demo-time";
import { formatBalance, formatCount, formatSignedCount } from "@/lib/format";

type Movement = ClubPoints["movements"][number];

export function PointsHistory({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const hasComing = points.pending.length > 0 || points.expiringSoon.length > 0;
  return (
    <Section title={t("historyTitle")}>
      {points.movements.length === 0 && !hasComing ? (
        <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
      ) : (
        <div className="relative flex flex-col gap-4 pl-8 before:absolute before:inset-y-2 before:left-[11px] before:w-0.5 before:rounded-full before:bg-border">
          {hasComing && <ComingUp points={points} />}
          {byMonth(points.movements, locale).map((month) => (
            <Group key={month.name} title={month.name}>
              {month.movements.map((m) => (
                <MovementLine key={m.id} movement={m} language={points.language} />
              ))}
            </Group>
          ))}
        </div>
      )}
    </Section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <h3 id={id} className="wg-display text-sm font-semibold text-muted">
        {title}
      </h3>
      <ul aria-labelledby={id} className="flex flex-col gap-1">
        {children}
      </ul>
    </div>
  );
}

// what will change the balance next, soonest first, above a line for today
function ComingUp({ points }: { points: ClubPoints }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  const coming = [
    ...points.expiringSoon.map((p) => ({ expires: true, at: p.expiresAt, points: p.points })),
    ...points.pending.map((p) => ({ expires: false, at: p.availableAt, points: p.points })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <>
      <Group title={t("comingUp")}>
        {coming.map((c) => {
          const line = { points: formatCount(c.points, locale), date: formatMyt(c.at, locale, "date") };
          return c.expires ? (
            <li
              key={`expires-${c.at}`}
              className="relative flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-[var(--radius)] bg-warning-soft px-3 py-2.5 text-sm"
            >
              <Dot className="top-4 rotate-45 rounded-[2px] bg-warning" />
              <span className="font-semibold">{t("expiring", line)}</span>
              <SpendThem />
            </li>
          ) : (
            <li key={`pending-${c.at}`} className="relative py-1.5 text-sm font-semibold">
              <Dot className="top-2.5 rounded-full border-2 border-success bg-background" />
              {t("pendingLine", line)}
            </li>
          );
        })}
      </Group>
      {points.pending.length > 0 && <p className="-mt-3 text-xs text-muted">{t("pendingBody")}</p>}
      <p className="relative flex items-center gap-2 wg-display text-sm font-bold">
        <Dot className="top-1 rounded-full bg-accent" />
        {t("today")}
        <span aria-hidden className="h-px flex-1 bg-border" />
      </p>
    </>
  );
}

// a mark on the timeline's rail, beside its line
function Dot({ className }: { className: string }) {
  return <span aria-hidden className={`absolute -left-[26px] size-3 ring-4 ring-background ${className}`} />;
}

export function SpendThem() {
  const t = useTranslations("club.points");
  return (
    <Link href="/rewards" className="font-semibold whitespace-nowrap text-foreground underline underline-offset-4">
      {t("spendThem")}
    </Link>
  );
}

// colour follows the kind of movement the server sent; the sign carries the meaning
const DOTS: Partial<Record<Movement["type"], string>> = {
  earn: "bg-success",
  return: "bg-success",
  spend: "bg-foreground",
  expire: "bg-warning",
  clawback: "bg-danger",
  debt_repayment: "bg-danger",
};

function MovementLine({ movement: m, language }: { movement: Movement; language: ClubPoints["language"] }) {
  const t = useTranslations("club.points");
  const locale = useLocale();
  return (
    <li className="relative flex items-start justify-between gap-3 py-1.5">
      <Dot className={`top-2.5 rounded-full ${DOTS[m.type] ?? "bg-muted"}`} />
      <div className="flex min-w-0 flex-col gap-0.5">
        {/* worded by the server in the Customer's message language */}
        <span lang={language} className="text-sm font-semibold break-words">
          {m.label}
        </span>
        <span className="text-xs text-muted">
          {m.company.name} · {formatMyt(m.at, locale, "date")}
        </span>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5 tabular-nums">
        <span
          className={`wg-display text-sm font-bold ${m.type === "earn" ? "rounded-full bg-success-soft px-2 text-success-soft-foreground" : ""}`}
        >
          {formatSignedCount(m.points, locale)}
        </span>
        <span className="text-xs text-muted">
          {t("balanceAfter", { points: formatBalance(m.balanceAfter, locale) })}
        </span>
      </div>
    </li>
  );
}

// the server sends them newest first, so each month's are already side by side
function byMonth(movements: Movement[], locale: string) {
  const months: { name: string; movements: Movement[] }[] = [];
  for (const m of movements) {
    const name = formatMytMonth(m.at, locale);
    const last = months.at(-1);
    if (last && last.name === name) last.movements.push(m);
    else months.push({ name, movements: [m] });
  }
  return months;
}
