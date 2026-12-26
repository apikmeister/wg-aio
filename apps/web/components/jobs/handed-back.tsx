"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import type { StaffJob } from "@/lib/jobs";

export function Overpaid({ job }: { job: StaffJob }) {
  const t = useTranslations("counter");
  const locale = useLocale();
  if (job.overpaidSen === 0) return null;
  return <p className="text-sm">{t("overpaid", { amount: formatRm(job.overpaidSen, locale) })}</p>;
}

const JUST_NOW_MS = 30 * 60_000;

// how a collected Job ends, at the counter or on the Job; where to go next only just after handing back
export function HandedBack({ job }: { job: StaffJob }) {
  const t = useTranslations("counter");
  const tCheckIn = useTranslations("checkIn");
  const locale = useLocale();
  const clock = useQuery({ queryKey: ["clock"], queryFn: () => dataOrThrow(api.GET("/api/public/clock")) });
  const at = job.steps.find((s) => s.step === "collected")?.at;
  const justNow =
    at !== undefined && clock.data !== undefined && Date.parse(clock.data.now) - Date.parse(at) < JUST_NOW_MS;
  return (
    <Panel
      title={t("handedBackTitle")}
      body={
        at
          ? t("handedBack", { name: job.customer.name, time: formatMyt(at, locale, justNow ? "time" : "dateTime") })
          : undefined
      }
      tone="good"
    >
      <Overpaid job={job} />
      {justNow && (
        <div className="flex flex-wrap gap-3">
          <Link href="/board" className={buttonVariants({ variant: "primary" })}>
            {t("backToBoard")}
          </Link>
          {/* a full page load, so the scanner gets its camera */}
          <a href="/check-in" className={buttonVariants({ variant: "secondary" })}>
            {tCheckIn("next")}
          </a>
        </div>
      )}
    </Panel>
  );
}
