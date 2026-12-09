"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Checkbox, Description, Input, Label, TextArea, TextField } from "@heroui/react";
import { ADJUSTMENT_CATEGORIES } from "@wg/contract/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { customerKey } from "@/components/admin/customers/keys";
import type { CustomerProfile } from "@/components/admin/customers/keys";
import { InlineRadios } from "@/components/customer-fields";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem } from "@/components/problem-state";
import { SuccessBox } from "@/components/success-box";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { formatSignedCount } from "@/lib/format";

type Category = (typeof ADJUSTMENT_CATEGORIES)[number];

// a whole number, with an optional minus sign; the server still checks it
const toPoints = (typed: string) => {
  const clean = typed.trim().replace(/^[−–]/, "-").replace(/[,\s]/g, "");
  return /^-?\d{1,7}$/.test(clean) && Number(clean) !== 0 ? Number(clean) : null;
};

export function AdjustPanel({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const tAdjustments = useTranslations("adjustments");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState("");
  const [category, setCategory] = useState<Category | null>(null);
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [qualifying, setQualifying] = useState(false);
  const points = toPoints(typed);

  const raise = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/admin/adjustments", {
          body: {
            customerId: p.id,
            points: points!,
            category: category!,
            reason: reason.trim(),
            ...(p.can.qualifyingAdjustment ? { qualifying } : {}),
            ...(password ? { password } : {}),
          },
        }),
      ),
    onSuccess: async () => {
      setTyped("");
      setCategory(null);
      setReason("");
      setPassword("");
      setQualifying(false);
      await queryClient.invalidateQueries({ queryKey: customerKey(p.id) });
    },
  });
  // the server asks for the password only when it needs it
  const askPassword = password !== "" || problemInfo(raise.error).slug === "reauth-required";
  const ready = points !== null && category !== null && reason.trim() !== "";
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ready) raise.mutate();
  };
  const done = raise.data;

  return (
    <Panel title={t("adjustTitle")} body={t("adjustBody")} live={false}>
      {done && (
        <SuccessBox title={t(done.status === "pending" ? "waitingTitle" : "adjustedTitle")}>
          <p>
            {t(done.status === "pending" ? "waitingDone" : "adjustedDone", {
              points: formatSignedCount(done.points, locale),
            })}
          </p>
        </SuccessBox>
      )}
      <form aria-label={t("adjustTitle")} onSubmit={submit} noValidate className="flex flex-col gap-4">
        <TextField value={typed} onChange={setTyped} className="max-w-xs">
          <Label>{t("adjustPoints")}</Label>
          <Input inputMode="numeric" autoComplete="off" />
          <Description>{t("adjustHint")}</Description>
        </TextField>
        <InlineRadios
          label={t("category")}
          values={ADJUSTMENT_CATEGORIES}
          name={(c) => tAdjustments(`category.${c}`)}
          value={category}
          onChange={setCategory}
        />
        <TextField value={reason} onChange={setReason} maxLength={500}>
          <Label>{t("reason")}</Label>
          <TextArea rows={2} />
        </TextField>
        {p.can.qualifyingAdjustment && (
          <Checkbox isSelected={qualifying} onChange={setQualifying}>
            <Checkbox.Content>
              <Checkbox.Control>
                <Checkbox.Indicator />
              </Checkbox.Control>
              <Label>{tAdjustments("qualifying")}</Label>
            </Checkbox.Content>
          </Checkbox>
        )}
        {askPassword && (
          <TextField value={password} onChange={setPassword} className="max-w-sm">
            <Label>{t("password")}</Label>
            <Input type="password" autoComplete="current-password" />
          </TextField>
        )}
        <ScreenProblem error={raise.error} messages="customers" />
        <Button type="submit" variant="primary" className="self-start" isDisabled={!ready} isPending={raise.isPending}>
          {t("sendAdjust")}
        </Button>
      </form>
    </Panel>
  );
}

export function BlackInvitePanel({ profile: p }: { profile: CustomerProfile }) {
  const t = useTranslations("customers");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const invite = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/customers/{id}/black-invite", { params: { path: { id: p.id } } })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: customerKey(p.id) }),
  });

  return (
    <Panel title={t("blackTitle")} body={t("blackBody")} live={false}>
      {invite.data && (
        <SuccessBox title={t("invitedTitle")}>
          <p>{t("invitedDone", { date: formatMyt(invite.data.heldUntil, locale, "date") })}</p>
        </SuccessBox>
      )}
      <ScreenProblem error={invite.error} messages="customers" />
      <Button variant="secondary" className="self-start" isPending={invite.isPending} onPress={() => invite.mutate()}>
        {t("invite")}
      </Button>
    </Panel>
  );
}
