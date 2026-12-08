"use client";

import { useState } from "react";
import { Button, Label, Radio, RadioGroup, Skeleton } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { BottomBar, choiceCard } from "@/components/club/parts";
import { BillTable, dueAfter } from "@/components/jobs/bill-table";
import type { BillChoice } from "@/components/jobs/bill-table";
import { Panel } from "@/components/jobs/panel";
import { PointsSlider } from "@/components/jobs/points-slider";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm } from "@/lib/format";
import type { JobBill } from "@/lib/jobs";

export const billKey = (jobId: string) => ["club", "job", jobId, "bill"];

export function JobBillPanel({ jobId }: { jobId: string }) {
  const t = useTranslations("bill");
  const bill = useQuery({
    queryKey: billKey(jobId),
    queryFn: () =>
      dataOrThrow(api.GET("/api/club/jobs/{id}/bill", { params: { path: { id: jobId } } })) as Promise<JobBill>,
  });

  if (bill.isPending) {
    return (
      <div role="status" aria-label={t("loading")} className="flex flex-col gap-3">
        <Skeleton className="h-6 w-40 rounded-[var(--radius)]" />
        <Skeleton className="h-48 w-full rounded-[var(--radius)]" />
      </div>
    );
  }
  if (bill.isError) return <ProblemState error={bill.error} onRetry={() => void bill.refetch()} />;
  if (bill.data.amountDueSen === 0) {
    return <Paid bill={bill.data} />;
  }
  return <PayBill bill={bill.data} />;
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

function PayBill({ bill }: { bill: JobBill }) {
  const t = useTranslations("memberJob");
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [voucherId, setVoucherId] = useState<string | null>(null);
  const [wanted, setWanted] = useState(0);

  const voucher = bill.vouchers.find((v) => v.id === voucherId) ?? null;
  const most = voucher ? voucher.maxPoints : bill.maxPoints;
  const points = Math.min(wanted, most);
  const choice: BillChoice = {
    voucher: voucher && {
      label: voucher.name ? localName(voucher.name, locale) : tBill("voucher"),
      valueSen: voucher.valueSen,
    },
    points,
  };
  const due = dueAfter(bill, choice);

  const pay = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/jobs/{id}/checkout", {
          params: { path: { id: bill.jobId } },
          body: { ...(voucher ? { voucherId: voucher.id } : {}), points },
        }),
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
      <section className="flex flex-col gap-4 rounded-[var(--radius)] border border-accent bg-surface p-5">
        <h2 className="wg-display text-lg font-bold">{tBill("title")}</h2>
        <BillTable bill={bill} title={tBill("title")} choice={choice} />
      </section>

      {bill.vouchers.length > 0 && !bill.voucherUsed && (
        <RadioGroup
          value={voucherId ?? "none"}
          onChange={(v) => setVoucherId(v === "none" ? null : v)}
          className="flex flex-col gap-2"
        >
          <Label>{t("voucher")}</Label>
          {[null, ...bill.vouchers].map((v) => (
            <Radio key={v?.id ?? "none"} value={v?.id ?? "none"} className={choiceCard}>
              <Radio.Content>
                <Radio.Control>
                  <Radio.Indicator />
                </Radio.Control>
                <Label className="min-w-0 break-words">
                  {v
                    ? t("voucherOption", {
                        name: v.name ? localName(v.name, locale) : tBill("voucher"),
                        value: formatRm(v.valueSen, locale),
                      })
                    : t("noVoucher")}
                </Label>
              </Radio.Content>
            </Radio>
          ))}
        </RadioGroup>
      )}

      <PointsSlider bill={bill} most={most} points={points} onChange={setWanted} messages="memberJob" />

      <ScreenProblem messages="memberJob" error={pay.error} />
      <BottomBar>
        <Button variant="primary" size="lg" fullWidth isPending={pay.isPending} onPress={() => pay.mutate()}>
          {due > 0 ? t("payOnline", { amount: formatRm(due, locale) }) : t("payWithPoints")}
        </Button>
      </BottomBar>
    </>
  );
}
