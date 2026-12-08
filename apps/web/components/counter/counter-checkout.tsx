"use client";

import { useState } from "react";
import Link from "next/link";
import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { BackLink } from "@/components/back-link";
import { useStaffJob } from "@/components/job-detail/job-detail-screen";
import { BillTable } from "@/components/jobs/bill-table";
import { Panel } from "@/components/jobs/panel";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { vehicleName } from "@/lib/club";
import { formatCount, formatRm } from "@/lib/format";
import type { AdminJobBill } from "@/lib/jobs";
import { PayForm } from "./pay-form";
import type { Paid } from "./pay-form";
import { CounterPayments } from "./void-payment";

// under the Job's own key, so anything that changes the Job reads the bill again too
export const counterBillKey = (id: string) => ["admin", "job", id, "bill"];

export function CounterCheckoutScreen({ id }: { id: string }) {
  const t = useTranslations("counter");
  const tJob = useTranslations("jobDetail");
  const job = useStaffJob(id);
  const bill = useQuery({
    queryKey: counterBillKey(id),
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/jobs/{id}/bill", { params: { path: { id } } })) as Promise<AdminJobBill>,
  });
  const [receipt, setReceipt] = useState<Paid | null>(null);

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
          {receipt ? (
            <Receipt paid={receipt} jobId={id} />
          ) : current.amountDueSen === 0 ? (
            <PaidInFull bill={bill.data} jobId={id} />
          ) : (
            <PayForm key={current.amountDueSen} bill={current} job={job.data} onPaid={setReceipt} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-5">
          <CounterPayments job={job.data} payments={payments} onVoided={() => setReceipt(null)} />
        </div>
      </div>
    </div>
  );
}

function PaidInFull({ bill, jobId }: { bill: AdminJobBill; jobId: string }) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  return (
    <Panel title={t("paidInFull")} body={t("paidInFullBody")} tone="good">
      <BillTable bill={bill.bill} title={tBill("staffTitle")} />
      <BackToJob jobId={jobId} />
    </Panel>
  );
}

// what was just taken, as the server recorded it
function Receipt({ paid, jobId }: { paid: Paid; jobId: string }) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  const tMethod = useTranslations("jobDetail.methods");
  const locale = useLocale();
  const rows = [
    ...(paid.voucher ? [{ label: tBill("voucher"), sen: paid.voucher.valueSen }] : []),
    ...(paid.points > 0
      ? [{ label: tBill("points", { count: formatCount(paid.points, locale) }), sen: paid.pointsValueSen }]
      : []),
    ...paid.payments.map((p) => ({ label: tMethod(p.method), sen: p.amountSen })),
  ];
  return (
    <Panel title={t("receiptTitle")} body={t("receiptBody")} tone="good">
      <ul className="flex flex-col text-sm">
        {rows.map((row, i) => (
          <li key={i} className="flex justify-between gap-3 border-b border-separator py-2">
            <span className="break-words">{row.label}</span>
            <span className="whitespace-nowrap tabular-nums">{formatRm(row.sen, locale)}</span>
          </li>
        ))}
      </ul>
      <BackToJob jobId={jobId} />
    </Panel>
  );
}

function BackToJob({ jobId }: { jobId: string }) {
  const t = useTranslations("counter");
  return (
    <Link href={`/jobs/${jobId}`} className={`${buttonVariants({ variant: "primary" })} self-start`}>
      {t("backToJob")}
    </Link>
  );
}
