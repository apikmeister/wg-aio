"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Description, Input, Label, Radio, RadioGroup, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QrScanner } from "@/components/check-in/qr-scanner";
import { staffJobKey } from "@/components/job-detail/job-detail-screen";
import { BillTable, dueAfter } from "@/components/jobs/bill-table";
import type { BillChoice } from "@/components/jobs/bill-table";
import { PointsSlider } from "@/components/jobs/points-slider";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm, toSen } from "@/lib/format";
import type { BillVoucher, CounterPaid, JobBill, StaffJob } from "@/lib/jobs";

export type Paid = CounterPaid;

const METHODS = ["duitnow_qr", "debit_card", "credit_card"] as const;
type Method = (typeof METHODS)[number];
type Line = { method: Method; amount: string };
const MOST_LINES = 5;
const MESSAGES = "counter";

const box = "flex flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-5";

export function PayForm({ bill, job, onPaid }: { bill: JobBill; job: StaffJob; onPaid: (paid: Paid) => void }) {
  const t = useTranslations("counter");
  const tBill = useTranslations("bill");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [voucher, setVoucher] = useState<{ token: string; found: BillVoucher } | null>(null);
  const [wanted, setWanted] = useState(0);
  const [lines, setLines] = useState<Line[]>([{ method: "duitnow_qr", amount: "" }]);

  const most = voucher ? voucher.found.maxPoints : bill.maxPoints;
  const points = Math.min(wanted, most);
  const choice: BillChoice = {
    voucher: voucher && {
      label: voucher.found.name ? localName(voucher.found.name, locale) : tBill("voucher"),
      valueSen: voucher.found.valueSen,
    },
    points,
  };
  const due = Math.max(0, dueAfter(bill, choice));

  // the last payment takes whatever the others leave
  const others = lines.slice(0, -1).map((l) => toSen(l.amount));
  const rest = due - others.reduce<number>((sum, sen) => sum + (sen ?? 0), 0);
  const ready = due === 0 || (others.every((sen) => sen !== null && sen > 0) && rest > 0);

  const pay = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/jobs/{id}/counter-checkout", {
          params: { path: { id: bill.jobId } },
          body: {
            ...(voucher ? { voucherToken: voucher.token } : {}),
            points,
            payments:
              due === 0
                ? []
                : lines.map((l, i) => ({ method: l.method, amountSen: i === lines.length - 1 ? rest : others[i]! })),
          },
        }),
      ) as Promise<Paid>,
    onSuccess: (paid) => {
      onPaid(paid);
      void queryClient.invalidateQueries({ queryKey: staffJobKey(job.id) });
    },
  });

  const setLine = (i: number, change: Partial<Line>) =>
    setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));

  return (
    <>
      <section className={box}>
        <h2 className="wg-display text-lg font-bold">{tBill("staffTitle")}</h2>
        <BillTable bill={bill} title={tBill("staffTitle")} choice={choice} />
      </section>

      <section className={box} aria-label={t("discounts")}>
        {!bill.voucherUsed && (
          <VoucherField
            jobId={bill.jobId}
            applied={voucher?.found ?? null}
            onApplied={(token, found) => setVoucher(found ? { token, found } : null)}
          />
        )}
        <PointsSlider
          bill={bill}
          most={most}
          points={points}
          onChange={setWanted}
          messages={MESSAGES}
          name={job.customer.name}
        />
      </section>

      <form
        className={box}
        aria-label={t("payment")}
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (ready) pay.mutate();
        }}
      >
        <h2 className="wg-display text-lg font-bold">{t("payment")}</h2>
        {due > 0 &&
          lines.map((line, i) => {
            const last = i === lines.length - 1;
            return (
              <fieldset key={i} className="flex flex-col gap-3 border-b border-separator pb-4">
                <legend className="mb-2 font-semibold">{t("paymentN", { n: i + 1 })}</legend>
                <RadioGroup
                  aria-label={t("method")}
                  value={line.method}
                  onChange={(v) => setLine(i, { method: v as Method })}
                  orientation="horizontal"
                  className="flex flex-wrap gap-x-5 gap-y-2"
                >
                  {METHODS.map((m) => (
                    <Radio key={m} value={m}>
                      <Radio.Content>
                        <Radio.Control>
                          <Radio.Indicator />
                        </Radio.Control>
                        <Label>{t(`methods.${m}`)}</Label>
                      </Radio.Content>
                    </Radio>
                  ))}
                </RadioGroup>
                {last ? (
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm text-muted">{lines.length > 1 ? t("theRest") : t("amount")}</span>
                    <span className="wg-display text-lg font-bold tabular-nums">
                      {formatRm(Math.max(0, rest), locale)}
                    </span>
                  </p>
                ) : (
                  <TextField value={line.amount} onChange={(amount) => setLine(i, { amount })}>
                    <Label>{t("amountRm")}</Label>
                    <Input inputMode="decimal" autoComplete="off" className="max-w-40" />
                  </TextField>
                )}
                {lines.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="self-start"
                    onPress={() => setLines(lines.filter((_, j) => j !== i))}
                  >
                    {t("removePayment", { n: i + 1 })}
                  </Button>
                )}
              </fieldset>
            );
          })}
        {due > 0 && rest <= 0 && <p className="text-sm font-medium text-danger">{t("tooMuch")}</p>}
        {due > 0 && lines.length < MOST_LINES && (
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            onPress={() => setLines([...lines, { method: "duitnow_qr", amount: "" }])}
          >
            {t("split")}
          </Button>
        )}
        <ScreenProblem messages={MESSAGES} error={pay.error} />
        <Button type="submit" variant="primary" size="lg" isDisabled={!ready} isPending={pay.isPending}>
          {due > 0 ? t("take", { amount: formatRm(due, locale) }) : t("takeNoMoney")}
        </Button>
      </form>
    </>
  );
}

// the Voucher's QR, scanned or typed; the server says what it takes off this bill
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
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) check.mutate(token.trim());
        }}
      >
        <TextField value={token} onChange={setToken} className="flex-1">
          <Label>{t("voucherCode")}</Label>
          <Input autoComplete="off" />
          <Description>{t("voucherHint")}</Description>
        </TextField>
        <Button type="submit" variant="secondary" isPending={check.isPending} isDisabled={!token.trim()}>
          {t("apply")}
        </Button>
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
      <ScreenProblem messages={MESSAGES} error={check.error} />
    </div>
  );
}
