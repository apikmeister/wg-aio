"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { PersonaList, usePersonas } from "@/components/demo/personas";
import { linkStyle } from "@/components/links";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";
import { useProblem, useSignedIn } from "./shared";

type Props = { demo?: boolean; persona?: string | null; returnTo?: string | null };

export function AdminSignIn({ demo = false, persona = null, returnTo = null }: Props) {
  const t = useTranslations("signIn");
  const tDemo = useTranslations("demo");
  const tHelp = useTranslations("signInHelp");
  const signedIn = useSignedIn(returnTo);
  const { problem, locked, clear, fail } = useProblem();
  const [picked, setPicked] = useState(persona);
  // null until typed, so a persona picked by a hop can fill the form once the cards load
  const [typedIdentifier, setIdentifier] = useState<string | null>(null);
  const [typedPassword, setPassword] = useState<string | null>(null);
  const preset = usePresetStaff(demo, picked);
  const identifier = typedIdentifier ?? preset?.identifier ?? "";
  const password = typedPassword ?? preset?.password ?? "";

  const signIn = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/auth/sign-in", { body: { identifier: toIdentifier(identifier), password } })),
    onMutate: clear,
    onSuccess: signedIn,
    onError: fail,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    signIn.mutate();
  };
  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={identifier} onChange={setIdentifier}>
          <Label>{t("identifier")}</Label>
          <Input autoComplete="username" />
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
          isDisabled={!identifier.trim() || !password || locked}
        >
          {t("submit")}
        </Button>
        <Link href="/forgot" className={`self-center ${linkStyle}`}>
          {tHelp("forgotLink")}
        </Link>
      </form>
      {demo && (
        <section className="flex flex-col gap-2 border-t border-separator pt-4">
          <h2 className="text-sm font-semibold">{tDemo("personasTitle")}</h2>
          <p className="text-xs text-muted">{tDemo("staffLead")}</p>
          <div className="max-h-96 overflow-y-auto pr-1">
            <PersonaList
              site="admin"
              picked={picked}
              onUse={(p) => {
                if (p.kind !== "staff") return;
                setPicked(p.id);
                setIdentifier(p.identifier);
                setPassword(p.password);
                clear();
              }}
            />
          </div>
        </section>
      )}
    </div>
  );
}

function usePresetStaff(demo: boolean, picked: string | null) {
  const personas = usePersonas("admin", demo);
  if (!picked) return undefined;
  const found = personas.data?.personas.find((p) => p.id === picked);
  return found?.kind === "staff" ? found : undefined;
}
