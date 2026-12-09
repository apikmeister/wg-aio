"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Payments } from "@/components/job-detail/history";
import { ManagerApprovalFields, useManagerApproval } from "@/components/manager-approval";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatRm } from "@/lib/format";
import { staffJobKey } from "@/lib/jobs";
import type { JobPayment, StaffJob } from "@/lib/jobs";

export function CounterPayments({
  job,
  payments,
  onVoided,
}: {
  job: StaffJob;
  payments: JobPayment[];
  onVoided: () => void;
}) {
  const t = useTranslations("counter");
  const [voiding, setVoiding] = useState<JobPayment | null>(null);
  const voidable = (p: JobPayment) =>
    job.can.voidPayment && job.step === "ready" && p.kind === "balance" && p.status === "succeeded";

  return (
    <Payments
      payments={payments}
      action={(p) =>
        voidable(p) && (
          <Button size="sm" variant="danger-soft" onPress={() => setVoiding(p)} isDisabled={voiding?.id === p.id}>
            {t("void")}
          </Button>
        )
      }
    >
      {voiding && (
        <VoidForm
          key={voiding.id}
          job={job}
          payment={voiding}
          onClose={(done) => {
            setVoiding(null);
            if (done) onVoided();
          }}
        />
      )}
    </Payments>
  );
}

function VoidForm({ job, payment, onClose }: { job: StaffJob; payment: JobPayment; onClose: (done: boolean) => void }) {
  const t = useTranslations("counter");
  const tMethod = useTranslations("jobDetail.methods");
  const tApproval = useTranslations("managerApproval");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const approval = useManagerApproval();

  const voidIt = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/payments/{id}/void", {
          params: { path: { id: payment.id } },
          body: approval.body!,
        }),
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) });
      onClose(true);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    voidIt.mutate();
  };

  return (
    <form
      aria-label={t("voidTitle")}
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-[var(--radius)] border border-danger p-4"
      noValidate
    >
      <h3 className="font-semibold">{t("voidTitle")}</h3>
      <p className="text-sm text-muted">
        {t("voidWhich", { method: tMethod(payment.method), amount: formatRm(payment.amountSen, locale) })}
      </p>
      <ManagerApprovalFields approvers={job.approvers} approval={approval} />
      <ScreenProblem messages={["counter", "managerApproval"]} error={voidIt.error} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" isDisabled={!approval.body} isPending={voidIt.isPending}>
          {t("voidPayment")}
        </Button>
        <Button variant="ghost" onPress={() => onClose(false)}>
          {tApproval("cancel")}
        </Button>
      </div>
    </form>
  );
}
