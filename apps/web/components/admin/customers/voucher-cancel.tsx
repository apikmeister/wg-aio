"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { customerKey } from "@/components/admin/customers/keys";
import { ManagerApprovalFields, useManagerApproval } from "@/components/manager-approval";
import type { Approver, ManagerApprovalBody } from "@/components/manager-approval";
import { ScreenProblem } from "@/components/problem-state";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatCount } from "@/lib/format";

const cancelVoucher = (id: string, body: ManagerApprovalBody) =>
  dataOrThrow(api.POST("/api/admin/vouchers/{id}/cancel", { params: { path: { id } }, body }));

export type Cancelled = Awaited<ReturnType<typeof cancelVoucher>>;

export function CancelVoucher({
  customerId,
  voucherId,
  name,
  approvers,
  onCancelled,
}: {
  customerId: string;
  voucherId: string;
  name: string;
  approvers: Approver[];
  onCancelled: (result: Cancelled) => void;
}) {
  const t = useTranslations("customers");
  const tApproval = useTranslations("managerApproval");
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const approval = useManagerApproval();

  const cancel = useMutation({
    mutationFn: () => cancelVoucher(voucherId, approval.body!),
    onSuccess: async (result) => {
      onCancelled(result);
      setOpen(false);
      await queryClient.invalidateQueries({ queryKey: customerKey(customerId) });
    },
  });

  if (!open) {
    return (
      <Button size="sm" variant="danger-soft" className="self-start" onPress={() => setOpen(true)}>
        {t("cancelVoucher", { name })}
      </Button>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (approval.body) cancel.mutate();
  };
  return (
    <form
      aria-label={t("cancelTitle")}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-4 rounded-[var(--radius)] border border-danger p-4"
    >
      <h3 className="font-semibold">{t("cancelTitle")}</h3>
      <p className="text-sm text-muted">{t("cancelWhich", { name })}</p>
      <ManagerApprovalFields approvers={approvers} approval={approval} />
      <ScreenProblem messages={["customers", "managerApproval"]} error={cancel.error} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" variant="danger" isDisabled={!approval.body} isPending={cancel.isPending}>
          {t("confirmCancel")}
        </Button>
        <Button variant="ghost" onPress={() => setOpen(false)}>
          {tApproval("cancel")}
        </Button>
      </div>
    </form>
  );
}

// what came back, as the server worked it out
export function CancelledBox({ result }: { result: Cancelled }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const lot = result.returnedLot;
  return (
    <SuccessBox title={t("cancelledTitle")}>
      {lot ? (
        <>
          <p>
            {t("returned", { points: formatCount(lot.points, locale), date: formatMyt(lot.expiresAt, locale, "date") })}
          </p>
          {!lot.qualifying && <p>{t("notQualifyingNote")}</p>}
          {lot.debtRepaid > 0 && <p>{t("debtRepaid", { points: formatCount(lot.debtRepaid, locale) })}</p>}
        </>
      ) : (
        <p>{t("nothingReturned")}</p>
      )}
    </SuccessBox>
  );
}
