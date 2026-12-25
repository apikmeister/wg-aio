"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { Button, Disclosure, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { storyStaffFirst } from "@/components/demo/demo-hub";
import { PersonaList, usePersonas } from "@/components/demo/personas";
import type { Persona } from "@/components/demo/personas";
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
  const [checked, setChecked] = useState(false);
  // null until typed, so a persona picked by a hop can fill the form once the cards load
  const [typedIdentifier, setIdentifier] = useState<string | null>(null);
  const [typedPassword, setPassword] = useState<string | null>(null);
  const preset = usePresetStaff(demo, picked);
  const identifier = typedIdentifier ?? preset?.identifier ?? "";
  const password = typedPassword ?? preset?.password ?? "";
  const identifierMissing = checked && !identifier.trim();
  const passwordMissing = checked && !password;

  const signIn = useMutation({
    mutationFn: () =>
      dataOrThrow(api.POST("/api/admin/auth/sign-in", { body: { identifier: toIdentifier(identifier), password } })),
    onMutate: clear,
    onSuccess: signedIn,
    onError: fail,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (identifier.trim() && password) signIn.mutate();
  };
  const use = (p: Persona) => {
    if (p.kind !== "staff") return;
    setPicked(p.id);
    setIdentifier(p.identifier);
    setPassword(p.password);
    clear();
  };
  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={identifier} onChange={setIdentifier} isInvalid={identifierMissing}>
          <Label>{t("identifier")}</Label>
          <Input autoComplete="username" />
          <FieldError>{t("identifierMissing")}</FieldError>
        </TextField>
        <TextField value={password} onChange={setPassword} isInvalid={passwordMissing}>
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
      {demo && (
        <section className="flex flex-col gap-2 border-t border-separator pt-4">
          <h2 className="text-sm font-semibold">{tDemo("personasTitle")}</h2>
          <p className="text-xs text-muted">{tDemo("staffLead")}</p>
          <StaffCards picked={picked} onUse={use} />
        </section>
      )}
    </div>
  );
}

// the staff the demo story meets, and everyone else folded away
function StaffCards({ picked, onUse }: { picked: string | null; onUse: (p: Persona) => void }) {
  const t = useTranslations("demo");
  const personas = usePersonas("admin");
  const { story, rest } = storyStaffFirst(personas.data?.personas ?? []);
  const storyIds = new Set(story.map((p) => p.id));
  return (
    <div className="flex flex-col gap-3">
      <PersonaList site="admin" picked={picked} pick={(all) => (story.length > 0 ? story : all)} onUse={onUse} />
      {story.length > 0 && rest.length > 0 && (
        <Disclosure defaultExpanded={rest.some((p) => p.id === picked)} className="border-y border-separator">
          <Disclosure.Heading level={3}>
            <Disclosure.Trigger className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm font-semibold">
              <span>
                {t("showAllStaff")} <span className="font-normal text-muted tabular-nums">{rest.length}</span>
              </span>
              <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            <Disclosure.Body className="px-0 pt-1 pb-3">
              <PersonaList
                site="admin"
                picked={picked}
                pick={(all) => all.filter((p) => !storyIds.has(p.id))}
                onUse={onUse}
              />
            </Disclosure.Body>
          </Disclosure.Content>
        </Disclosure>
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
