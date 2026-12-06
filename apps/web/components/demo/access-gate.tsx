"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";

export type GateError = { slug: "wrong-code" | "locked" | "invalid-token"; retryAfterSeconds?: number };

export function AccessGate({ initialError }: { initialError: GateError | null }) {
  const t = useTranslations("gate");
  const tErr = useTranslations("errors");
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<ProblemInfo | null>(initialError);

  const enter = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/demo/enter", { body: { code: code.trim() } })),
    onMutate: () => setError(null),
    onSuccess: () => {
      router.replace(window.location.pathname);
      router.refresh();
    },
    onError: (e) => setError(problemInfo(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    enter.mutate();
  };

  let message: string | null = null;
  if (error?.slug === "locked") {
    message = tErr("locked", { minutes: Math.max(1, Math.ceil((error.retryAfterSeconds ?? 3600) / 60)) });
  } else if (error?.slug === "invalid-token") {
    message = t("invalid-token");
  } else if (error?.slug === "network" || error?.slug === "bad-gateway") {
    message = tErr("badGateway");
  } else if (error) {
    // the same words for every wrong code
    message = t("wrong-code");
  }

  return (
    <main className="flex flex-1 flex-col items-center justify-center px-4 py-12">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4" noValidate>
        <h1 className="wg-display text-2xl font-bold">{t("heading")}</h1>
        <TextField value={code} onChange={setCode}>
          <Label>{t("code")}</Label>
          <Input autoComplete="off" autoCapitalize="off" spellCheck={false} />
        </TextField>
        {message && (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{message}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        <Button type="submit" variant="primary" fullWidth isPending={enter.isPending} isDisabled={!code.trim()}>
          {t("submit")}
        </Button>
      </form>
    </main>
  );
}
