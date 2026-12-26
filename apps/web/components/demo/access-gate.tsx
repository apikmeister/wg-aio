"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useProblemText } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import type { ProblemInfo } from "@/lib/api/browser";

export type GateError = { slug: "wrong-code" | "locked" | "invalid-token"; retryAfterSeconds?: number };

export function AccessGate({ initialError }: { initialError: GateError | null }) {
  const t = useTranslations("gate");
  const problemText = useProblemText();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<ProblemInfo | null>(initialError);

  const enter = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/demo/enter", { body: { code: code.trim() } })),
    onMutate: () => setError(null),
    onSuccess: () => {
      const { pathname, search } = window.location;
      const query = new URLSearchParams(search);
      // the gate's own, so they'd only bring it back
      query.delete("error");
      query.delete("retry");
      router.replace(query.size > 0 ? `${pathname}?${query}` : pathname);
      router.refresh();
    },
    onError: (e) => setError(problemInfo(e)),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setChecked(true);
    if (code.trim()) enter.mutate();
  };

  let message: string | null = null;
  if (error?.slug === "invalid-token") {
    message = t("invalid-token");
  } else if (error && ["locked", "network", "bad-gateway"].includes(error.slug)) {
    // a lockout lasts the hour unless the backend says otherwise
    message = problemText({ retryAfterSeconds: 3600, ...error });
  } else if (error) {
    // the same words for every wrong code
    message = t("wrong-code");
  }

  return (
    <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center justify-center px-4 py-12">
      <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4" noValidate>
        {/* no name or logo here: the gate shouldn't say whose demo it is */}
        <div className="flex flex-col gap-2">
          <h1 className="wg-display text-2xl font-bold text-balance">{t("heading")}</h1>
          <p className="text-sm text-muted">{t("lead")}</p>
        </div>
        <TextField value={code} onChange={setCode} isInvalid={checked && !code.trim()}>
          <Label>{t("code")}</Label>
          <Input autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <FieldError>{t("codeMissing")}</FieldError>
        </TextField>
        {message && (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{message}</Alert.Description>
            </Alert.Content>
          </Alert>
        )}
        <Button type="submit" variant="primary" fullWidth isPending={enter.isPending}>
          {t("submit")}
        </Button>
      </form>
    </main>
  );
}
