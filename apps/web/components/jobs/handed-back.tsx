"use client";

import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { formatMyt } from "@/lib/demo-time";
import type { StaffJob } from "@/lib/jobs";

// how a collected Job ends, at the counter or on the Job, with where to go next
export function HandedBack({ job }: { job: StaffJob }) {
  const t = useTranslations("counter");
  const tCheckIn = useTranslations("checkIn");
  const locale = useLocale();
  const at = job.steps.find((s) => s.step === "collected")?.at;
  return (
    <Panel
      title={t("handedBackTitle")}
      body={at ? t("handedBack", { name: job.customer.name, time: formatMyt(at, locale, "time") }) : undefined}
      tone="good"
    >
      <div className="flex flex-wrap gap-3">
        <Link href="/board" className={buttonVariants({ variant: "primary" })}>
          {t("backToBoard")}
        </Link>
        {/* a full page load, so the scanner gets its camera */}
        <a href="/check-in" className={buttonVariants({ variant: "secondary" })}>
          {tCheckIn("next")}
        </a>
      </div>
    </Panel>
  );
}
