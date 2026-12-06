import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { buttonVariants } from "@heroui/styles";
import { getLocale, getTranslations } from "next-intl/server";
import { BayBoard } from "@/components/board/bay-board";
import { EmptyState } from "@/components/states";
import { labelForPath } from "@/lib/nav";
import { backendFor, requireMe } from "@/lib/server/backend";

type Search = Record<string, string | string[] | undefined>;

const DAY_MS = 24 * 60 * 60 * 1000;
const INTL_LOCALE: Record<string, string> = { en: "en-GB", ms: "ms-MY", "zh-CN": "zh-CN" };

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const isDay = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
const shiftDay = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
// Malaysia has no daylight saving, so a fixed +08:00 is exact
const mytDay = (iso: string) => new Date(Date.parse(iso) + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("board") };
}

export default async function BoardPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe("admin");
  const role = me.staff?.role;
  if (!role || !labelForPath("/board", role)) notFound();
  const t = await getTranslations("board");
  const locale = await getLocale();
  const search = await searchParams;
  const api = await backendFor("admin");

  // the business clock decides what today is; a Detailer only ever gets today
  const clock = await api.GET("/api/public/clock");
  if (!clock.data) throw new Error(`clock: backend answered ${clock.response.status}`);
  const today = mytDay(clock.data.now);
  const picked = one(search.date);
  const date = role !== "detailer" && isDay(picked) ? picked : today;

  // Staff tied to a Branch see their own; the Owner picks one
  let branchId = me.staff?.branchId ?? null;
  let branches: { id: string; code: string; name: string }[] = [];
  if (!branchId) {
    const dashboard = await api.GET("/api/admin/dashboard");
    branches = dashboard.data?.branches ?? [];
    const wanted = one(search.branch);
    branchId = branches.find((b) => b.id === wanted)?.id ?? branches[0]?.id ?? null;
  }

  const href = (next: { branch?: string; date?: string }) => {
    const q = new URLSearchParams();
    const b = next.branch ?? (branches.length > 0 ? branchId : null);
    if (b) q.set("branch", b);
    const d = next.date ?? date;
    if (d !== today) q.set("date", d);
    const s = q.toString();
    return s ? `/board?${s}` : "/board";
  };
  const dayLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${date}T12:00:00Z`));
  const link = buttonVariants({ variant: "secondary", size: "sm" });
  const branchName = branches.find((b) => b.id === branchId)?.name;

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="wg-display text-2xl font-bold">{t(role === "detailer" ? "todayTitle" : "title")}</h1>
          <p className="text-muted">
            {branchName ? `${branchName} · ` : ""}
            <time dateTime={date}>{dayLabel}</time>
          </p>
        </div>

        {branches.length > 1 && (
          <nav aria-label={t("branches")} className="flex flex-wrap gap-2">
            {branches.map((b) => (
              <Link
                key={b.id}
                href={href({ branch: b.id })}
                aria-current={b.id === branchId ? "page" : undefined}
                className={`${link} aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground`}
              >
                {b.name}
              </Link>
            ))}
          </nav>
        )}

        {role !== "detailer" && (
          <nav aria-label={t("days")} className="flex flex-wrap gap-2">
            <Link href={href({ date: shiftDay(date, -1) })} className={link}>
              {t("previousDay")}
            </Link>
            {date !== today && (
              <Link href={href({ date: today })} className={link}>
                {t("today")}
              </Link>
            )}
            <Link href={href({ date: shiftDay(date, 1) })} className={link}>
              {t("nextDay")}
            </Link>
          </nav>
        )}
      </div>

      {branchId ? <BayBoard branchId={branchId} date={date} /> : <EmptyState title={t("noBranch")} />}
    </>
  );
}
