"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";
import { toIdentifier } from "@/lib/phone";
import { ProblemAlert, useProblem, useSignedIn } from "./shared";

export function AdminSignIn() {
  const t = useTranslations("signIn");
  const signedIn = useSignedIn();
  const { problem, locked, clear, fail } = useProblem();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");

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
    </form>
  );
}
