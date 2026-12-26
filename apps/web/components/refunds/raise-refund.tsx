"use client";

import { useState } from "react";
import Link from "next/link";
import { Button, Description, FieldError, Input, Label, TextArea, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { formatCount, formatRm, toSen } from "@/lib/format";

export type RaiseState = NonNullable<Json<"/api/admin/jobs/{id}", "get">["refund"]>;
type RaiseOn = { jobId: string } | { carSaleId: string };

// worth a place on the screen: a request can be raised, or one is waiting
export const offersRefund = (state: RaiseState | null): state is RaiseState =>
  !!state && (state.canRaise || !!state.open);

// "Request a refund" where the server allows one, or the request already waiting
// quiet: a small text button, for lists where every row could offer one
export function RaiseRefund({
  on,
  state,
  onRaised,
  quiet = false,
}: {
  on: RaiseOn;
  state: RaiseState;
  onRaised: () => unknown;
  quiet?: boolean;
}) {
  const t = useTranslations("refundRaise");
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  const raise = useMutation({
    mutationFn: (amountSen: number) =>
      dataOrThrow(api.POST("/api/admin/refund-requests", { body: { ...on, amountSen, reason: reason.trim() } })),
    onSuccess: () => onRaised(),
  });

  const raised = raise.data;
  if (raised) {
    return (
      <OpenRequest
        amountSen={raised.amountSen}
        frozenPoints={raised.lot?.status === "frozen" ? raised.lot.remaining : null}
      />
    );
  }
  if (state.open) return <OpenRequest amountSen={state.open.amountSen} frozenPoints={state.open.frozenPoints} />;
  if (!state.canRaise) return null;

  const left = formatRm(state.leftSen, locale);
  const typed = amount.trim() === "" ? null : toSen(amount);
  const amountError =
    amount.trim() === ""
      ? undefined
      : typed === null || typed <= 0
        ? t("notAmount")
        : typed > state.leftSen
          ? t("overLeft", { amount: left })
          : undefined;

  if (!asking && quiet) {
    return (
      <Button size="sm" variant="ghost" className="-ms-3 self-start" onPress={() => setAsking(true)}>
        {t("request")}
      </Button>
    );
  }
  if (!asking) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-sm text-muted">{t("left", { amount: left })}</p>
        <Button variant="secondary" onPress={() => setAsking(true)}>
          {t("request")}
        </Button>
      </div>
    );
  }

  return (
    <form
      aria-label={t("request")}
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (typed !== null && !amountError) raise.mutate(typed);
      }}
    >
      <TextField value={amount} onChange={setAmount} isInvalid={!!amountError}>
        <Label>{t("amount")}</Label>
        <Input inputMode="decimal" autoComplete="off" className="max-w-40" />
        <Description>{t("left", { amount: left })}</Description>
        <FieldError>{amountError}</FieldError>
      </TextField>
      <TextField value={reason} onChange={setReason}>
        <Label>{t("reason")}</Label>
        <TextArea rows={2} />
        <Description>{t("reasonHint")}</Description>
      </TextField>
      <ScreenProblem error={raise.error} messages="refundRaise" />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="primary"
          isDisabled={typed === null || !!amountError || reason.trim() === ""}
          isPending={raise.isPending}
        >
          {t("send")}
        </Button>
        <Button variant="ghost" onPress={() => setAsking(false)}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

function OpenRequest({ amountSen, frozenPoints }: { amountSen: number; frozenPoints: number | null }) {
  const t = useTranslations("refundRaise");
  const locale = useLocale();
  return (
    <div role="status" aria-label={t("openTitle")} className="flex flex-col items-start gap-1 text-sm">
      <p className="font-semibold">{t("open", { amount: formatRm(amountSen, locale) })}</p>
      {frozenPoints !== null && <p>{t("frozen", { points: formatCount(frozenPoints, locale) })}</p>}
      <Link href="/refunds" className="font-medium underline underline-offset-2">
        {t("seeQueue")}
      </Link>
    </div>
  );
}
