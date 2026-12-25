"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CodeStep } from "@/components/code-step";
import { Panel } from "@/components/jobs/panel";
import { PhoneField } from "@/components/phone-field";
import { ScreenProblem } from "@/components/problem-state";
import { Done } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { CLUB_PROFILE_KEY } from "@/lib/club";
import { useCountdown } from "@/lib/countdown";
import { COUNTRY_CODES, formatPhone, toE164 } from "@/lib/phone";

// a code goes to the new number; whether it's someone else's is only said once the code is right
export function PhoneChange({ phone }: { phone: string }) {
  const t = useTranslations("club.profile.phone");
  const tSignIn = useTranslations("signIn");
  const queryClient = useQueryClient();
  const [countryCode, setCountryCode] = useState<string>(COUNTRY_CODES[0]);
  const [local, setLocal] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [resendAt, setResendAt] = useState<number | null>(null);
  const resendIn = useCountdown(resendAt);

  const send = useMutation({
    mutationFn: async (to: string) => {
      const { resendInSeconds } = await dataOrThrow(api.POST("/api/club/profile/phone/code", { body: { phone: to } }));
      return { to, resendInSeconds };
    },
    onSuccess: ({ to, resendInSeconds }) => {
      setSentTo(to);
      setResendAt(Date.now() + resendInSeconds * 1000);
    },
    onError: (e) => {
      const p = problemInfo(e);
      if (p.slug === "too-soon" && p.retryAfterSeconds) setResendAt(Date.now() + p.retryAfterSeconds * 1000);
    },
  });

  const change = useMutation({
    mutationFn: (to: string) => dataOrThrow(api.PUT("/api/club/profile/phone", { body: { phone: to, code } })),
    onSuccess: (saved) => {
      queryClient.setQueryData(CLUB_PROFILE_KEY, saved);
      setSentTo(null);
      setLocal("");
      setCode("");
    },
  });

  const startOver = () => {
    setSentTo(null);
    setCode("");
    send.reset();
    change.reset();
  };

  return (
    <Panel title={t("title")} live={false}>
      <p className="wg-display text-lg font-semibold break-all tabular-nums">{formatPhone(phone)}</p>
      <p className="text-sm text-muted">{t("lead")}</p>
      {change.data && <Done>{t("moved", { phone: formatPhone(change.data.phone) })}</Done>}
      {sentTo ? (
        <CodeStep
          sentTo={sentTo}
          code={code}
          onCode={setCode}
          problem={<ScreenProblem error={change.error ?? send.error} messages="club.profile.phone" />}
          submitLabel={t("change")}
          pending={change.isPending}
          onSubmit={() => change.mutate(sentTo)}
          resendIn={resendIn}
          resendPending={send.isPending}
          onResend={() => send.mutate(sentTo)}
          onChangeNumber={startOver}
        />
      ) : (
        <form
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            change.reset();
            send.mutate(toE164(countryCode, local));
          }}
          className="flex flex-col gap-4"
          noValidate
        >
          <PhoneField
            label={t("new")}
            countryCode={countryCode}
            onCountryCode={setCountryCode}
            local={local}
            onLocal={setLocal}
          />
          <ScreenProblem error={send.error} messages="club.profile.phone" />
          <Button
            type="submit"
            variant="secondary"
            className="self-start"
            isPending={send.isPending}
            isDisabled={!local.trim()}
          >
            {tSignIn("sendCode")}
          </Button>
        </form>
      )}
    </Panel>
  );
}
