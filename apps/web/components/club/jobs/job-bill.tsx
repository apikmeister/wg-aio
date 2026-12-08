"use client";

import { Button, Label, RadioGroup, Skeleton } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BottomBar, choiceCard } from "@/components/club/parts";
import { RadioOption } from "@/components/customer-fields";
import { useBillChoice } from "@/components/jobs/bill-choice";
import type { BillChoice } from "@/components/jobs/bill-choice";
import { BillTable } from "@/components/jobs/bill-table";
import { Panel } from "@/components/jobs/panel";
import { PointsSlider, usePointsRule } from "@/components/jobs/points-slider";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm } from "@/lib/format";
import { billKey } from "@/lib/jobs";
import type { JobBill } from "@/lib/jobs";

export function JobBillPanel({ jobId }: { jobId: string }) {
  const t = useTranslations("bill");
  const choice = useBillChoice();
  const bill = useQuery({
    queryKey: [...billKey(jobId), choice.query],
    queryFn: () =>
      dataOrThrow(
        api.GET("/api/club/jobs/{id}/bill", { params: { path: { id: jobId }, query: choice.query } }),
      ) as Promise<JobBill>,
    placeholderData: keepPreviousData,
  });

  if (bill.isPending) {
    return (
      <div role="status" aria-label={t("loading")} className="flex flex-col gap-3">
        <Skeleton className="h-6 w-40 rounded-[var(--radius)]" />
        <Skeleton className="h-48 w-full rounded-[var(--radius)]" />
      </div>
    );
  }
  if (!bill.data) return <ProblemState error={bill.error} onRetry={() => void bill.refetch()} />;
  if (bill.data.amountDueSen === 0) return <Paid bill={bill.data} />;
  return <PayBill bill={bill.data} choice={choice} repricing={bill.isPlaceholderData} />;
}

function Paid({ bill }: { bill: JobBill }) {
  const t = useTranslations("memberJob");
  const tBill = useTranslations("bill");
  return (
    <Panel title={t("paidTitle")} body={t("paidBody")} tone="good">
      <BillTable bill={bill} title={tBill("title")} />
    </Panel>
  );
}

function PayBill({ bill, choice, repricing }: { bill: JobBill; choice: BillChoice; repricing: boolean }) {
  const t = useTranslations("memberJob");
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const pointsRule = usePointsRule(bill);
  const due = bill.chosen.amountDueSen;

  const pay = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/jobs/{id}/checkout", { params: { path: { id: bill.jobId } }, body: choice.query }),
      ),
    onSuccess: (result) => {
      if ("fullyCovered" in result) {
        void queryClient.invalidateQueries({ queryKey: billKey(bill.jobId) });
        return;
      }
      router.push(`/pay/${result.id}`);
    },
  });

  return (
    <>
      <Panel title={tBill("title")} tone="good" live={false}>
        <BillTable bill={bill} title={tBill("title")} />
      </Panel>

      {bill.vouchers.length > 0 && !bill.voucherUsed && (
        <RadioGroup
          value={choice.voucherId ?? "none"}
          onChange={(v) => choice.setVoucher(bill, v === "none" ? null : v)}
          className="flex flex-col gap-2"
        >
          <Label>{t("voucher")}</Label>
          <RadioOption value="none" className={choiceCard}>
            {t("noVoucher")}
          </RadioOption>
          {bill.vouchers.map((v) => (
            <RadioOption key={v.id} value={v.id} className={choiceCard}>
              {t("voucherOption", {
                name: v.name ? localName(v.name, locale) : tBill("voucher"),
                value: formatRm(v.valueSen, locale),
              })}
            </RadioOption>
          ))}
        </RadioGroup>
      )}

      <PointsSlider
        balance={bill}
        most={choice.most(bill)}
        points={choice.points}
        onChange={choice.setPoints}
        messages="memberJob"
      />

      <ScreenProblem messages="memberJob" error={pay.error} texts={{ "points-steps": pointsRule }} />
      <BottomBar>
        <Button
          variant="primary"
          size="lg"
          fullWidth
          isPending={pay.isPending}
          isDisabled={repricing}
          onPress={() => pay.mutate()}
        >
          {due > 0 ? t("payOnline", { amount: formatRm(due, locale) }) : t("payWithPoints")}
        </Button>
      </BottomBar>
    </>
  );
}
