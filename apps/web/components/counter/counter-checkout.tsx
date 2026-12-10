"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useLocale, useTranslations } from "next-intl";
import { BackLink } from "@/components/back-link";
import { CollectButton } from "@/components/job-detail/actions";
import { useStaffJob } from "@/components/job-detail/job-detail-screen";
import { BillTable } from "@/components/jobs/bill-table";
import { Panel } from "@/components/jobs/panel";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { problemInfo } from "@/lib/api/browser";
import { vehicleName } from "@/lib/club";
import { formatMyt } from "@/lib/demo-time";
import { formatRm } from "@/lib/format";
import type { CounterPaid, JobBill, StaffJob } from "@/lib/jobs";
import { PayForm, useCounterBill } from "./pay-form";
import { CounterPayments } from "./void-payment";

export function CounterCheckoutScreen({ id }: { id: string }) {
  const t = useTranslations("counter");
  const tJob = useTranslations("jobDetail");
  const job = useStaffJob(id);
  const bill = useCounterBill(id);
  const [receipt, setReceipt] = useState<CounterPaid | null>(null);

  const slug = problemInfo(bill.error ?? job.error).slug;
  if (slug === "not-found") return <EmptyState title={tJob("notFound")} />;
  if (slug === "job-not-ready") {
    return (
      <EmptyState
        title={t("notReady")}
        action={
          <Link href={`/jobs/${id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            {t("backToJob")}
          </Link>
        }
      />
    );
  }
  if (!bill.data || !job.data) return <QueryState query={bill.data ? job : bill} rows={4} />;

  const { bill: current, payments } = bill.data;
  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
      <BackLink href={`/jobs/${id}`}>{t("backToJob")}</BackLink>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="text-sm text-muted">{t("jobCode", { code: current.jobCode })}</p>
        <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
        <p className="break-words">
          {vehicleName(job.data.vehicle)} · {job.data.customer.name}
        </p>
      </div>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          {job.data.step === "collected" ? (
            <HandedBack job={job.data} />
          ) : receipt ? (
            <Receipt paid={receipt} bill={current} job={job.data} />
          ) : current.amountDueSen === 0 ? (
            <PaidInFull bill={current} job={job.data} />
          ) : (
            <PayForm bill={bill.data} job={job.data} onPaid={setReceipt} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <CounterPayments job={job.data} payments={payments} onVoided={() => setReceipt(null)} />
        </div>
      </div>
    </div>
  );
}

function PaidInFull({ bill, job }: { bill: JobBill; job: StaffJob }) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  return (
    <Panel title={t("paidInFull")} body={t("paidInFullBody")} tone="good">
      <BillTable bill={bill} title={tBill("staffTitle")} />
      <CollectButton job={job} />
      <BackToJob jobId={job.id} />
    </Panel>
  );
}

function Receipt({ paid, bill, job }: { paid: CounterPaid; bill: JobBill; job: StaffJob }) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  const tMethod = useTranslations("jobDetail.methods");
  const locale = useLocale();
  return (
    <Panel title={t("receiptTitle")} body={t("receiptBody")} tone="good">
      <p className="font-medium break-words">
        {t("receiptFor", { code: bill.jobCode, vehicle: vehicleName(job.vehicle), name: job.customer.name })}
      </p>
      <BillTable bill={bill} title={tBill("staffTitle")} />
      <p className="flex justify-between gap-3 font-semibold">
        <span>{t("total")}</span>
        <span className="tabular-nums">{formatRm(bill.afterDiscountSen, locale)}</span>
      </p>
      {paid.payments.length > 0 && (
        <ul aria-label={t("taken")} className="flex flex-col text-sm">
          {paid.payments.map((p) => (
            <li key={p.id} className="flex justify-between gap-3 border-b border-separator py-2">
              <span className="break-words">{tMethod(p.method)}</span>
              <span className="whitespace-nowrap tabular-nums">{formatRm(p.amountSen, locale)}</span>
            </li>
          ))}
        </ul>
      )}
      <CollectButton job={job} />
      <BackToJob jobId={job.id} />
    </Panel>
  );
}

function HandedBack({ job }: { job: StaffJob }) {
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

function BackToJob({ jobId }: { jobId: string }) {
  const t = useTranslations("counter");
  return (
    <Link href={`/jobs/${jobId}`} className={`${buttonVariants({ variant: "ghost" })} self-start`}>
      {t("backToJob")}
    </Link>
  );
}
