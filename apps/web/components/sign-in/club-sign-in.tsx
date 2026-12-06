"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api/browser";
import { COUNTRY_CODES, toE164 } from "@/lib/phone";
import { isLocale } from "@/lib/prefs";
import { ProblemAlert, rememberLanguage, useCountdown, useProblem } from "./shared";

type Method = "phone" | "email";

export function ClubSignIn() {
  const t = useTranslations("signIn");
  const [method, setMethod] = useState<Method>("phone");

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-1 rounded-[var(--radius)] bg-default p-1">
        {(["phone", "email"] as const).map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            onClick={() => setMethod(m)}
            className="rounded-[calc(var(--radius)*0.75)] px-3 py-2 text-sm font-medium text-muted aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {t(m === "phone" ? "withPhone" : "withEmail")}
          </button>
        ))}
      </div>
      {method === "phone" ? <PhoneFlow /> : <EmailForm />}
    </div>
  );
}

function useSignedIn() {
  const router = useRouter();
  return (me: { uiLanguage: string }) => {
    if (isLocale(me.uiLanguage)) rememberLanguage(me.uiLanguage);
    router.replace("/");
    router.refresh();
  };
}

function PhoneFlow() {
  const t = useTranslations("signIn");
  const locale = useLocale();
  const signedIn = useSignedIn();
  const { problem, locked, clear, fail } = useProblem();
  const [countryCode, setCountryCode] = useState<string>(COUNTRY_CODES[0]);
  const [local, setLocal] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const resendIn = useCountdown(resendAt);

  const send = useMutation({
    mutationFn: async (phone: string) => {
      const { data, error } = await api.POST("/api/club/auth/otp", { body: { phone } });
      if (error) throw error;
      return { phone, resendInSeconds: data.resendInSeconds };
    },
    onMutate: clear,
    onSuccess: ({ phone, resendInSeconds }) => {
      setSentTo(phone);
      setResendAt(Date.now() + resendInSeconds * 1000);
    },
    onError: (e) => {
      const p = fail(e);
      if (p.slug === "too-soon" && p.retryAfterSeconds) setResendAt(Date.now() + p.retryAfterSeconds * 1000);
    },
  });

  const verify = useMutation({
    mutationFn: async (phone: string) => {
      const language = isLocale(locale) ? locale : "en";
      const { data, error } = await api.POST("/api/club/auth/verify", { body: { phone, code, language } });
      if (error) throw error;
      return data;
    },
    onMutate: clear,
    onSuccess: signedIn,
    onError: fail,
  });

  if (!sentTo) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      send.mutate(toE164(countryCode, local));
    };
    return (
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <span id="phone-label" className="text-sm font-medium">
            {t("phone")}
          </span>
          <div className="flex gap-2">
            <select
              aria-label={t("country")}
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className="rounded-[calc(var(--radius)*0.75)] border border-field-border bg-field-background px-2 text-field-foreground"
            >
              {COUNTRY_CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <TextField aria-labelledby="phone-label" className="min-w-0 flex-1" value={local} onChange={setLocal}>
              <Input type="tel" inputMode="tel" autoComplete="tel-national" placeholder={t("phonePlaceholder")} />
            </TextField>
          </div>
        </div>
        <ProblemAlert problem={problem} />
        <Button type="submit" variant="primary" fullWidth isPending={send.isPending} isDisabled={!local.trim()}>
          {t("sendCode")}
        </Button>
      </form>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    verify.mutate(sentTo);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <p className="text-sm text-muted" role="status">
        {t("codeSent", { phone: sentTo })}
      </p>
      <TextField value={code} onChange={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} isDisabled={locked}>
        <Label>{t("code")}</Label>
        <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="tracking-[0.4em]" />
      </TextField>
      <ProblemAlert problem={problem} />
      <Button
        type="submit"
        variant="primary"
        fullWidth
        isPending={verify.isPending}
        isDisabled={code.length !== 6 || locked}
      >
        {t("verify")}
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="ghost"
          size="sm"
          isDisabled={resendIn > 0 || send.isPending}
          onPress={() => send.mutate(sentTo)}
        >
          {resendIn > 0 ? t("resendIn", { seconds: resendIn }) : t("resend")}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onPress={() => {
            setSentTo(null);
            setCode("");
            clear();
          }}
        >
          {t("changePhone")}
        </Button>
      </div>
    </form>
  );
}

function EmailForm() {
  const t = useTranslations("signIn");
  const signedIn = useSignedIn();
  const { problem, locked, clear, fail } = useProblem();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const signIn = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/club/auth/sign-in", { body: { email: email.trim(), password } });
      if (error) throw error;
      return data;
    },
    onMutate: clear,
    onSuccess: signedIn,
    onError: fail,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    signIn.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <TextField value={email} onChange={setEmail}>
        <Label>{t("email")}</Label>
        <Input type="email" autoComplete="email" inputMode="email" />
      </TextField>
      <TextField value={password} onChange={setPassword}>
        <Label>{t("password")}</Label>
        <Input type="password" autoComplete="current-password" />
      </TextField>
      <ProblemAlert problem={problem} />
      <Button
        type="submit"
        variant="primary"
        fullWidth
        isPending={signIn.isPending}
        isDisabled={!email.trim() || !password || locked}
      >
        {t("submit")}
      </Button>
    </form>
  );
}
