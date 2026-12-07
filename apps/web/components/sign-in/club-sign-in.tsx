"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Input, Label, ListBox, Select, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { PersonaList } from "@/components/demo/personas";
import type { CustomerPersona } from "@/components/demo/personas";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { COUNTRY_CODES, toE164 } from "@/lib/phone";
import { isLocale } from "@/lib/prefs";
import { useCountdown } from "@/lib/countdown";
import { useProblem, useSignedIn } from "./shared";

type Method = "phone" | "email";
// a code a persona card already asked for and read back
type Prefill = { phone: string; code: string; resendInSeconds: number; remounts: number };

type Props = { demo?: boolean; persona?: string | null; returnTo?: string | null };

export function ClubSignIn({ demo = false, persona = null, returnTo = null }: Props) {
  const t = useTranslations("signIn");
  const [method, setMethod] = useState<Method>("phone");
  const [prefill, setPrefill] = useState<Prefill | null>(null);

  return (
    <div className="flex flex-col gap-5">
      <ToggleButtonGroup
        aria-label={t("method")}
        selectionMode="single"
        disallowEmptySelection
        fullWidth
        selectedKeys={[method]}
        onSelectionChange={(keys) => {
          const [picked] = keys;
          if (picked === "phone" || picked === "email") setMethod(picked);
        }}
      >
        <ToggleButton id="phone">{t("withPhone")}</ToggleButton>
        <ToggleButton id="email">{t("withEmail")}</ToggleButton>
      </ToggleButtonGroup>
      {method === "phone" ? (
        <PhoneFlow key={prefill?.remounts ?? 0} demo={demo} prefill={prefill} returnTo={returnTo} />
      ) : (
        <EmailForm returnTo={returnTo} />
      )}
      {demo && (
        <CustomerCards
          initial={persona}
          onFilled={(filled) => {
            setMethod("phone");
            setPrefill({ ...filled, remounts: (prefill?.remounts ?? 0) + 1 });
          }}
        />
      )}
    </div>
  );
}

function CustomerCards({
  initial,
  onFilled,
}: {
  initial: string | null;
  onFilled: (filled: Omit<Prefill, "remounts">) => void;
}) {
  const t = useTranslations("demo");
  const { problem, clear, fail } = useProblem();
  const [picked, setPicked] = useState(initial);

  const use = useMutation({
    mutationFn: async (p: CustomerPersona) => {
      const { resendInSeconds } = await dataOrThrow(api.POST("/api/club/auth/otp", { body: { phone: p.phone } }));
      const { code } = await dataOrThrow(
        api.GET("/api/demo/personas/{id}/latest-code", { params: { path: { id: p.id } } }),
      );
      return { phone: p.phone, code, resendInSeconds };
    },
    onMutate: (p) => {
      clear();
      setPicked(p.id);
    },
    onSuccess: onFilled,
    onError: fail,
  });

  return (
    <section className="flex flex-col gap-2 border-t border-separator pt-4">
      <h2 className="text-sm font-semibold">{t("personasTitle")}</h2>
      <p className="text-xs text-muted">{t("customerLead")}</p>
      <ProblemAlert problem={problem} />
      <PersonaList
        site="club"
        picked={picked}
        busyId={use.isPending ? use.variables?.id : null}
        onUse={(p) => {
          if (p.kind === "customer" && p.enabled) use.mutate(p);
        }}
      />
    </section>
  );
}

function PhoneFlow({
  demo,
  prefill = null,
  returnTo,
}: {
  demo: boolean;
  prefill?: Prefill | null;
  returnTo: string | null;
}) {
  const t = useTranslations("signIn");
  const tDemo = useTranslations("demo");
  const locale = useLocale();
  const signedIn = useSignedIn(returnTo);
  const { problem, locked, clear, fail } = useProblem();
  const [countryCode, setCountryCode] = useState<string>(COUNTRY_CODES[0]);
  const [local, setLocal] = useState("");
  const [code, setCode] = useState(prefill?.code ?? "");
  const [sentTo, setSentTo] = useState<string | null>(prefill?.phone ?? null);
  const [resendAt, setResendAt] = useState<number | null>(() =>
    prefill ? Date.now() + prefill.resendInSeconds * 1000 : null,
  );
  const resendIn = useCountdown(resendAt);

  const send = useMutation({
    mutationFn: async (phone: string) => {
      const { resendInSeconds } = await dataOrThrow(api.POST("/api/club/auth/otp", { body: { phone } }));
      return { phone, resendInSeconds };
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
    mutationFn: (phone: string) => {
      const language = isLocale(locale) ? locale : "en";
      return dataOrThrow(api.POST("/api/club/auth/verify", { body: { phone, code, language } }));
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
            <Select
              aria-label={t("country")}
              className="w-28 shrink-0"
              value={countryCode}
              onChange={(key) => {
                if (key !== null) setCountryCode(String(key));
              }}
            >
              <Select.Trigger>
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover>
                <ListBox>
                  {COUNTRY_CODES.map((c) => (
                    <ListBox.Item key={c} id={c} textValue={c}>
                      {c}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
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
        {demo &&
          ` ${prefill?.phone === sentTo ? tDemo("codeFromInbox", { code: prefill.code }) : tDemo("codeInInbox")}`}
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

function EmailForm({ returnTo }: { returnTo: string | null }) {
  const t = useTranslations("signIn");
  const signedIn = useSignedIn(returnTo);
  const { problem, locked, clear, fail } = useProblem();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const signIn = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/club/auth/sign-in", { body: { email: email.trim(), password } })),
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
