"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useProblemText } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";

const WORD = "RESET";

// every clock move clears every cache, apart from the clock we were just told
export function useClockMoved() {
  const router = useRouter();
  const queryClient = useQueryClient();
  return (now: string) => {
    queryClient.setQueryData(["demo", "clock"], { now });
    void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "demo" || q.queryKey[1] !== "clock" });
    router.refresh();
  };
}

export function ResetDemo({ compact = false }: { compact?: boolean }) {
  const t = useTranslations("demo");
  const problemText = useProblemText();
  const locale = useLocale();
  const clockMoved = useClockMoved();
  const [confirming, setConfirming] = useState(false);
  const [word, setWord] = useState("");

  const reset = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/demo/reset", { body: { confirm: WORD } })),
    onSuccess: (result) => {
      setConfirming(false);
      setWord("");
      clockMoved(result.now);
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (word.trim() === WORD) reset.mutate();
  };

  let failure: string | null = null;
  if (reset.isError) {
    const p = problemInfo(reset.error);
    if (p.slug === "seed-check-failed") failure = t("resetFailed", { check: p.check ?? "?" });
    else if (p.slug === "too-many-requests") failure = t("resetTooSoon", { seconds: p.retryAfterSeconds ?? 30 });
    else failure = problemText(p);
  }

  return (
    <div className="flex flex-col gap-3">
      {!compact && <p className="text-sm text-muted">{t("resetLead")}</p>}
      {!confirming ? (
        <Button
          variant="danger-soft"
          size={compact ? "sm" : "md"}
          className="self-start"
          onPress={() => setConfirming(true)}
        >
          {t("resetStart")}
        </Button>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <TextField value={word} onChange={setWord} isDisabled={reset.isPending}>
            <Label>{t("resetConfirmLabel")}</Label>
            <Input autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          </TextField>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              variant="danger"
              size="sm"
              isPending={reset.isPending}
              isDisabled={word.trim() !== WORD}
            >
              {t("resetSubmit")}
            </Button>
            <Button variant="ghost" size="sm" isDisabled={reset.isPending} onPress={() => setConfirming(false)}>
              {t("resetCancel")}
            </Button>
          </div>
        </form>
      )}
      {reset.isPending && (
        <p role="status" className="text-sm text-muted">
          {t("resetting")}
        </p>
      )}
      {failure && (
        <Alert status="danger">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Description>{failure}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}
      {reset.isSuccess && (
        <div role="status" className="flex flex-col gap-2 text-sm">
          <p className="font-semibold">{t("resetDone", { time: formatMyt(reset.data.now, locale) })}</p>
          <ul aria-label={t("seedChecks")} className="flex flex-col gap-0.5 text-xs text-muted">
            {reset.data.checks.map((c) => (
              <li key={c.name} className="break-words">
                {c.name}: {t(c.status === "passed" ? "checkPassed" : "checkNotBuilt")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
