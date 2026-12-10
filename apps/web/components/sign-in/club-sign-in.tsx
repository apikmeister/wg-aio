"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Input, Label, TextField, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { CodeStep } from "@/components/code-step";
import { PersonaList } from "@/components/demo/personas";
import type { CustomerPersona } from "@/components/demo/personas";
import { linkStyle } from "@/components/links";
import { PhoneField } from "@/components/phone-field";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { readHandoff } from "@/lib/handoff";
import type { SizeClass } from "@/lib/handoff";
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

  const carried = handedOff(returnTo);

  return (
    <div className="flex flex-col gap-5">
      {carried && <Waiting carried={carried} />}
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

type Carried = { to: "book" | "quote"; size?: SizeClass; services: string[] };

// a Booking or Quotation Request the public site handed over, waiting behind sign-in
function handedOff(returnTo: string | null): Carried | null {
  if (!returnTo) return null;
  const url = new URL(returnTo, "http://club.invalid");
  const search = Object.fromEntries(url.searchParams);
  if (url.pathname === "/book") return { to: "book", ...readHandoff(search) };
  if (url.pathname === "/quotes/new")
    return { to: "quote", services: readHandoff({ services: search.service }).services };
  return null;
}

// named from the public catalogue, since nothing else can be read before sign-in
function Waiting({ carried }: { carried: Carried }) {
  const t = useTranslations("signIn.waiting");
  const tSizes = useTranslations("public.prices.sizes");
  const locale = useLocale();
  const id = useId();
  const catalogue = useQuery({
    queryKey: ["public", "catalogue"],
    queryFn: () => dataOrThrow(api.GET("/api/public/catalogue")),
  });
  const names = carried.services.flatMap((code) => {
    const found = catalogue.data?.services.find((s) => s.code === code);
    return found ? [localName(found.name, locale)] : [];
  });
  const some = carried.services.length > 0 || !!carried.size;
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
      {carried.size && <p className="mt-1 text-muted">{t("size", { size: tSizes(`${carried.size}.name`) })}</p>}
      <p className="mt-2 text-xs text-muted">{t(`${carried.to}${some ? "" : "Empty"}`)}</p>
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
        <PhoneField
          label={t("phone")}
          countryCode={countryCode}
          onCountryCode={setCountryCode}
          local={local}
          onLocal={setLocal}
        />
        <ProblemAlert problem={problem} />
        <Button type="submit" variant="primary" fullWidth isPending={send.isPending} isDisabled={!local.trim()}>
          {t("sendCode")}
        </Button>
      </form>
    );
  }

  return (
    <CodeStep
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
      onSubmit={() => verify.mutate(sentTo)}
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
      <Link href="/forgot" className={`self-center ${linkStyle}`}>
        {tHelp("forgotLink")}
      </Link>
    </form>
  );
}
