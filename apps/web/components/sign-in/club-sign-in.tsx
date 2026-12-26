"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import {
  Button,
  Description,
  FieldError,
  Input,
  Label,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CodeStep } from "@/components/code-step";
import { PersonaList } from "@/components/demo/personas";
import type { CustomerPersona } from "@/components/demo/personas";
import { linkStyle } from "@/components/links";
import { PhoneField } from "@/components/phone-field";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { usePublicCatalogue } from "@/lib/catalogue";
import { handedService, readHandoff } from "@/lib/handoff";
import type { SizeClass } from "@/lib/handoff";
import { COUNTRY_CODES, toE164 } from "@/lib/phone";
import { serviceName } from "@/lib/public-site";
import { isLocale } from "@/lib/prefs";
import { referralCode } from "@/lib/referral";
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

  const waiting = waitingFor(returnTo);

  return (
    <div className="flex flex-col gap-5">
      {waiting && <WaitingCard waiting={waiting} />}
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

// the code a friend's link put on the page they were headed for
const referralFrom = (returnTo: string | null) =>
  returnTo ? referralCode(new URL(returnTo, "http://club.invalid").searchParams.get("ref")) : null;

type WaitingFor = { to: "booking" | "quotation"; size?: SizeClass; services: string[] };

// a Booking or Quotation Request the public site handed over, waiting behind sign-in
function waitingFor(returnTo: string | null): WaitingFor | null {
  if (!returnTo) return null;
  const url = new URL(returnTo, "http://club.invalid");
  const search = Object.fromEntries(url.searchParams);
  if (url.pathname === "/book") return { to: "booking", ...readHandoff(search) };
  if (url.pathname === "/quotes/new") {
    const service = handedService(search);
    return { to: "quotation", services: service ? [service] : [] };
  }
  return null;
}

// named from the public catalogue, since nothing else can be read before sign-in
function WaitingCard({ waiting }: { waiting: WaitingFor }) {
  const t = useTranslations("signIn.waiting");
  const tSizes = useTranslations("public.prices.sizes");
  const locale = useLocale();
  const id = useId();
  const catalogue = usePublicCatalogue();
  const names = waiting.services.flatMap((code) => serviceName(catalogue.data?.services, code, locale) ?? []);
  // only claim picks the card can actually show
  const listsAnything = names.length > 0 || !!waiting.size;
  return (
    <section aria-labelledby={id} className="rounded-xl bg-default p-4 text-sm">
      <h2 id={id} className="font-semibold">
        {t("title")}
      </h2>
      {names.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
      {waiting.size && <p className="mt-1 text-muted">{t("size", { size: tSizes(`${waiting.size}.name`) })}</p>}
      <p className="mt-2 text-xs text-muted">{t(`${waiting.to}${listsAnything ? "" : "Empty"}`)}</p>
    </section>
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
  const [checked, setChecked] = useState(false);
  const [code, setCode] = useState(prefill?.code ?? "");
  const [sentTo, setSentTo] = useState<string | null>(prefill?.phone ?? null);
  const [resendAt, setResendAt] = useState<number | null>(() =>
    prefill ? Date.now() + prefill.resendInSeconds * 1000 : null,
  );
  const resendIn = useCountdown(resendAt);
  const linked = referralFrom(returnTo);
  const [referral, setReferral] = useState(linked ?? "");
  const [askReferral, setAskReferral] = useState(linked !== null);
  const badReferral = referral.trim() !== "" && !referralCode(referral.trim());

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
      const friend = referralCode(referral.trim());
      const given = friend && {
        code: friend,
        via: friend === linked ? ("link" as const) : ("code_at_signup" as const),
      };
      return dataOrThrow(
        api.POST("/api/club/auth/verify", {
          body: { phone, code, language, ...(given ? { referral: given } : {}) },
        }),
      );
    },
    onMutate: clear,
    onSuccess: (me) => {
      // a code that didn't count is said first, as they can't add it later
      if (!me.referral || me.referral === "applied") signedIn(me);
    },
    onError: fail,
  });

  if (!sentTo) {
    const submit = (e: FormEvent) => {
      e.preventDefault();
      setChecked(true);
      if (local.trim()) send.mutate(toE164(countryCode, local));
    };
    return (
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <PhoneField
          label={t("phone")}
          countryCode={countryCode}
          onCountryCode={setCountryCode}
          local={local}
          onLocal={setLocal}
          error={checked && !local.trim() ? t("phoneMissing") : undefined}
        />
        <ProblemAlert problem={problem} />
        <Button type="submit" variant="primary" fullWidth isPending={send.isPending}>
          {t("sendCode")}
        </Button>
      </form>
    );
  }

  const refused = verify.data?.referral;
  if (verify.data && refused && refused !== "applied") {
    return (
      <div role="status" className="flex flex-col gap-4">
        <p className="font-semibold">{t("referral.notUsed", { code: referral.trim().toUpperCase() })}</p>
        <p className="text-sm">{t(`referral.why.${refused}`)}</p>
        <Button variant="primary" fullWidth onPress={() => signedIn(verify.data)}>
          {t("referral.continue")}
        </Button>
      </div>
    );
  }

  return (
    <CodeStep
      extra={
        askReferral ? (
          <TextField value={referral} onChange={setReferral} isInvalid={badReferral}>
            <Label>{t("referral.label")}</Label>
            <Input autoComplete="off" autoCapitalize="characters" maxLength={8} className="uppercase" />
            <Description>{t("referral.hint")}</Description>
            <FieldError>{t("referral.wrong")}</FieldError>
          </TextField>
        ) : (
          <Button variant="ghost" size="sm" className="self-start" onPress={() => setAskReferral(true)}>
            {t("referral.ask")}
          </Button>
        )
      }
      sentTo={sentTo}
      hint={
        demo
          ? prefill?.phone === sentTo
            ? tDemo("codeFromInbox", { code: prefill.code })
            : tDemo("codeInInbox")
          : undefined
      }
      code={code}
      onCode={setCode}
      locked={locked}
      problem={<ProblemAlert problem={problem} />}
      submitLabel={t("verify")}
      pending={verify.isPending}
      onSubmit={() => {
        if (!badReferral) verify.mutate(sentTo);
      }}
      resendIn={resendIn}
      resendPending={send.isPending}
      onResend={() => send.mutate(sentTo)}
      onChangeNumber={() => {
        setSentTo(null);
        setCode("");
        clear();
      }}
    />
  );
}

function EmailForm({ returnTo }: { returnTo: string | null }) {
  const t = useTranslations("signIn");
  const tHelp = useTranslations("signInHelp");
  const signedIn = useSignedIn(returnTo);
  const { problem, locked, clear, fail } = useProblem();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [checked, setChecked] = useState(false);

  const signIn = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/club/auth/sign-in", { body: { email: email.trim(), password } })),
    onMutate: clear,
    onSuccess: signedIn,
    onError: fail,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (email.trim() && password) signIn.mutate();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <TextField value={email} onChange={setEmail} isInvalid={checked && !email.trim()}>
        <Label>{t("email")}</Label>
        <Input type="email" autoComplete="email" inputMode="email" />
        <FieldError>{t("emailMissing")}</FieldError>
      </TextField>
      <TextField value={password} onChange={setPassword} isInvalid={checked && !password}>
        <Label>{t("password")}</Label>
        <Input type="password" autoComplete="current-password" />
        <FieldError>{t("passwordMissing")}</FieldError>
      </TextField>
      <ProblemAlert problem={problem} />
      <Button type="submit" variant="primary" fullWidth isPending={signIn.isPending} isDisabled={locked}>
        {t("submit")}
      </Button>
      <Link href="/forgot" className={`self-center ${linkStyle}`}>
        {tHelp("forgotLink")}
      </Link>
    </form>
  );
}
