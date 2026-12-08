"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Input, Label, Radio, RadioGroup, TextArea, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Payments } from "@/components/job-detail/history";
import { staffJobKey } from "@/components/job-detail/job-detail-screen";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatRm } from "@/lib/format";
import type { JobPayment, StaffJob } from "@/lib/jobs";

const SIX_DIGITS = /^\d{6}$/;

// the Job's payments; a balance payment that still stands can be voided with a manager's PIN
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
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [approver, setApprover] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [reason, setReason] = useState("");

  const voidIt = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/payments/{id}/void", {
          params: { path: { id: payment.id } },
          body: { approverLoginId: approver!, pin, reason: reason.trim() },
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
  const ready = approver !== null && SIX_DIGITS.test(pin) && reason.trim() !== "";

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
      {job.approvers.length === 0 ? (
        <p className="text-sm font-medium">{t("noApprovers")}</p>
      ) : (
        <RadioGroup value={approver} onChange={setApprover} className="flex flex-col gap-2">
          <Label>{t("approver")}</Label>
          {job.approvers.map((a) => (
            <Radio key={a.id} value={a.id}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label>{a.name}</Label>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
      )}
      <TextField value={pin} onChange={setPin}>
        <Label>{t("pin")}</Label>
        <Input type="password" inputMode="numeric" autoComplete="off" maxLength={6} className="max-w-40" />
      </TextField>
      <TextField value={reason} onChange={setReason}>
        <Label>{t("reason")}</Label>
        <TextArea rows={2} />
      </TextField>
      <ScreenProblem messages="counter" error={voidIt.error} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" isDisabled={!ready} isPending={voidIt.isPending}>
          {t("voidPayment")}
        </Button>
        <Button variant="ghost" onPress={() => onClose(false)}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
