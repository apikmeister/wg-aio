"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Description, Input, Label, RadioGroup, TextField } from "@heroui/react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QrScanner } from "@/components/check-in/qr-scanner";
import { RadioOption } from "@/components/customer-fields";
import { useBillChoice } from "@/components/jobs/bill-choice";
import { BillTable } from "@/components/jobs/bill-table";
import { Panel } from "@/components/jobs/panel";
import { PointsSlider, usePointsRule } from "@/components/jobs/points-slider";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm, rmInput, toSen } from "@/lib/format";
import { counterBillKey, staffJobKey } from "@/lib/jobs";
import type { AdminJobBill, BillVoucher, CounterPaid, StaffJob } from "@/lib/jobs";

const METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const;
type Method = (typeof METHODS)[number];
// a following line shows what's due until someone types in it
type Line = { method: Method; amount: string; follows?: boolean };
const NEW_LINE: Line = { method: "duitnow_qr", amount: "" };
const WHOLE_BILL: Line = { ...NEW_LINE, follows: true };
const MOST_LINES = 5;

type BillQuery = { voucherId?: string; points: number; paying?: number[] };

export function useCounterBill(id: string, query: BillQuery = { points: 0 }) {
  return useQuery({
    queryKey: [...counterBillKey(id), query],
    queryFn: () =>
      dataOrThrow(api.GET("/api/admin/jobs/{id}/bill", { params: { path: { id }, query } })) as Promise<AdminJobBill>,
    placeholderData: keepPreviousData,
  });
}

export function PayForm({
  bill: unpriced,
  job,
  onPaid,
}: {
  bill: AdminJobBill;
  job: StaffJob;
  onPaid: (paid: CounterPaid) => void;
}) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const choice = useBillChoice();
  const [voucher, setVoucher] = useState<{ token: string; found: BillVoucher } | null>(null);
  const [entered, setLines] = useState<Line[]>([WHOLE_BILL]);
  // what the server says is due for the Voucher and Points chosen, before any payment
  const owed = useCounterBill(job.id, choice.query).data ?? unpriced;
  const lines = entered.map((l) => (l.follows ? { ...l, amount: rmInput(owed.bill.chosen.amountDueSen) } : l));

  const typed = lines.map((l) => toSen(l.amount));
  const paying = typed.filter((sen): sen is number => sen !== null && sen > 0);
  const priced = useCounterBill(job.id, { ...choice.query, ...(paying.length > 0 ? { paying } : {}) });
  const { bill, leftToPaySen } = priced.data ?? unpriced;
  const settled = priced.data !== undefined && !priced.isPlaceholderData;
  const due = bill.chosen.amountDueSen;
  const ready = settled && (due === 0 || (paying.length === lines.length && leftToPaySen === 0));
  const texts = { "points-steps": usePointsRule(bill) };
  const blanks = lines.flatMap((l, i) => (l.amount.trim() === "" ? [i] : []));
  const covered = leftToPaySen === 0 || !!entered[0]?.follows;

  const pay = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/counter-checkout", {
          params: { path: { id: job.id } },
          body: {
            ...(voucher ? { voucherToken: voucher.token } : {}),
            points: choice.points,
            payments: due === 0 ? [] : lines.map((l, i) => ({ method: l.method, amountSen: typed[i]! })),
          },
        }),
      ) as Promise<CounterPaid>,
    onSuccess: async (paid) => {
      await queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) });
      onPaid(paid);
    },
  });

  const setLine = (i: number, change: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...change, follows: !!l.follows && !("amount" in change) } : l)));

  // a payment that covered the whole bill starts again once there are two
  const split = () =>
    setLines([...entered.map((l) => (l.follows ? { ...l, amount: "", follows: false } : l)), NEW_LINE]);
  const remove = (i: number) => {
    const rest = lines.filter((_, j) => j !== i);
    setLines(rest.length === 1 && rest[0]!.amount.trim() === "" ? [{ ...rest[0]!, follows: true }] : rest);
  };

  return (
    <>
      <Panel title={tBill("staffTitle")} live={false}>
        <BillTable bill={bill} title={tBill("staffTitle")} />
      </Panel>

      <Panel title={t("discounts")} live={false}>
        {!bill.voucherUsed && (
          <VoucherField
            jobId={job.id}
            applied={voucher?.found ?? null}
            onApplied={(token, found) => {
              setVoucher(found ? { token, found } : null);
              choice.setVoucher(bill, found?.id ?? null);
            }}
          />
        )}
        <PointsSlider
          balance={bill}
          most={choice.most(bill)}
          points={choice.points}
          onChange={choice.setPoints}
          messages="counter"
          name={job.customer.name}
        />
        <ScreenProblem messages="counter" error={priced.error} texts={texts} />
      </Panel>

      <Panel title={t("payment")} live={false}>
        <form
          aria-label={t("payment")}
          className="flex flex-col gap-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            if (ready) pay.mutate();
          }}
        >
          {due > 0 &&
            lines.map((line, i) => (
              <fieldset key={i} className="flex flex-col gap-3 border-b border-separator pb-4">
                <legend className="mb-2 font-semibold">{t("paymentN", { n: i + 1 })}</legend>
                <RadioGroup
                  aria-label={t("method")}
                  value={line.method}
                  onChange={(v) => setLine(i, { method: v as Method })}
                  orientation="horizontal"
                  className="flex flex-wrap gap-x-5 gap-y-2 pointer-coarse:gap-y-0"
                >
                  {METHODS.map((m) => (
                    <RadioOption key={m} value={m}>
                      {t(`methods.${m}`)}
                    </RadioOption>
                  ))}
                </RadioGroup>
                <TextField value={line.amount} onChange={(amount) => setLine(i, { amount })}>
                  <Label>{t("amountRm")}</Label>
                  <Input inputMode="decimal" autoComplete="off" className="max-w-40" />
                </TextField>
                {lines.length > 1 && (
                  <Button size="sm" variant="ghost" className="self-start" onPress={() => remove(i)}>
                    {t("removePayment", { n: i + 1 })}
                  </Button>
                )}
              </fieldset>
            ))}
          {due > 0 && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3">
              {leftToPaySen < 0 ? (
                <p className="text-sm font-medium text-danger">{t("tooMuch")}</p>
              ) : (
                <p className="wg-display text-lg font-bold tabular-nums">
                  {covered
                    ? t("toTake", { amount: formatRm(due, locale) })
                    : t("leftToPay", { amount: formatRm(leftToPaySen, locale) })}
                </p>
              )}
              {settled && leftToPaySen > 0 && blanks.length === 1 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => setLine(blanks[0]!, { amount: rmInput(leftToPaySen) })}
                >
                  {t("fillRest", { amount: formatRm(leftToPaySen, locale) })}
                </Button>
              )}
              {settled && !ready && leftToPaySen >= 0 && (
                <p className="basis-full text-sm text-muted">
                  {blanks.length > 0 ? t("enterAmounts") : t("mustAddUp", { amount: formatRm(due, locale) })}
                </p>
              )}
            </div>
          )}
          {due > 0 && lines.length < MOST_LINES && (
            <Button variant="secondary" size="sm" className="self-start" onPress={split}>
              {t("split")}
            </Button>
          )}
          <ScreenProblem messages="counter" error={pay.error} texts={texts} />
          <Button type="submit" variant="primary" size="lg" isDisabled={!ready} isPending={pay.isPending}>
            {due > 0 ? t("take", { amount: formatRm(due, locale) }) : t("takeNoMoney")}
          </Button>
        </form>
      </Panel>
    </>
  );
}

function VoucherField({
  jobId,
  applied,
  onApplied,
}: {
  jobId: string;
  applied: BillVoucher | null;
  onApplied: (token: string, found: BillVoucher | null) => void;
}) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const [token, setToken] = useState("");
  const [camera, setCamera] = useState(false);
  const check = useMutation({
    mutationFn: (voucherToken: string) =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/voucher-scan", { params: { path: { id: jobId } }, body: { voucherToken } }),
      ) as Promise<BillVoucher>,
    onSuccess: (found, voucherToken) => {
      setCamera(false);
      onApplied(voucherToken, found);
    },
  });

  if (applied) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium break-words">
          {t("voucherApplied", {
            name: applied.name ? localName(applied.name, locale) : tBill("voucher"),
            value: formatRm(applied.valueSen, locale),
          })}
        </p>
        <Button size="sm" variant="ghost" onPress={() => onApplied("", null)}>
          {t("removeVoucher")}
        </Button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) check.mutate(token.trim());
        }}
      >
        <TextField value={token} onChange={setToken}>
          <Label>{t("voucherCode")}</Label>
          <div className="flex items-center gap-2">
            <Input autoComplete="off" className="min-w-0 flex-1" />
            <Button type="submit" variant="secondary" isPending={check.isPending} isDisabled={!token.trim()}>
              {t("apply")}
            </Button>
          </div>
          <Description>{t("voucherHint")}</Description>
        </TextField>
      </form>
      <Button size="sm" variant="ghost" className="self-start" onPress={() => setCamera(!camera)}>
        {camera ? t("closeCamera") : t("scanVoucher")}
      </Button>
      {camera && (
        <QrScanner
          onScan={(text) => {
            setToken(text);
            if (!check.isPending) check.mutate(text);
          }}
        />
      )}
      <ScreenProblem messages="counter" error={check.error} />
    </div>
  );
}
