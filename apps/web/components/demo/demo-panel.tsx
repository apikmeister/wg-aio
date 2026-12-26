"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Alert, Button, Input, Label, Separator, Skeleton, TextField } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemState, useProblemText } from "@/components/problem-state";
import { ResetDemo, useClockMoved } from "@/components/demo/reset-demo";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { formatMyt, fromMytInput, toMytInput } from "@/lib/demo-time";
import { DEMO_LINKS } from "@/lib/nav";

type Move = { advance: "1d" | "7d" | "1M" } | { setTo: string };

const ADVANCES = [
  ["1d", "advance1d"],
  ["7d", "advance7d"],
  ["1M", "advance1M"],
] as const;

// rootOrigin: the demo pages live on the public site, whichever site this is
export function DemoPanel({ rootOrigin }: { rootOrigin: string }) {
  const t = useTranslations("demo");
  const tNav = useTranslations("nav");
  const problemText = useProblemText();
  const locale = useLocale();
  const clockMoved = useClockMoved();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [movedTo, setMovedTo] = useState<string | null>(null);

  const clock = useQuery({
    queryKey: ["demo", "clock"],
    queryFn: () => dataOrThrow(api.GET("/api/demo/clock")),
  });

  const move = useMutation({
    mutationFn: (body: Move) => dataOrThrow(api.POST("/api/demo/clock", { body })),
    onMutate: () => setMovedTo(null),
    onSuccess: ({ now }) => {
      clockMoved(now);
      setMovedTo(now);
      setTyped(null);
    },
  });

  const setTime = (e: FormEvent) => {
    e.preventDefault();
    if (setValue) move.mutate({ setTo: fromMytInput(setValue) });
  };

  const now = clock.data?.now;
  const setValue = typed ?? (now ? toMytInput(now) : "");
  const failure = move.isError ? problemText(problemInfo(move.error)) : null;

  return (
    <div className="shrink-0">
      {open && (
        <section
          id="demo-panel"
          aria-label={t("panelOpen")}
          className="absolute inset-x-3 top-full z-50 mt-2 flex max-h-[75dvh] flex-col gap-4 overflow-y-auto rounded-[var(--radius)] border border-border bg-overlay p-4 text-left font-normal text-overlay-foreground shadow-xl sm:left-auto sm:w-80"
        >
          <div className="flex flex-col gap-1">
            <p className="text-xs font-semibold text-muted">{t("clockLabel")}</p>
            {clock.isPending && <Skeleton className="h-6 w-48 rounded-md" />}
            {clock.isError && <ProblemState error={clock.error} onRetry={() => void clock.refetch()} />}
            {now && <p className="wg-display text-lg font-bold">{formatMyt(now, locale)}</p>}
          </div>

          <div className="flex flex-wrap gap-2">
            {ADVANCES.map(([advance, label]) => (
              <Button
                key={advance}
                size="sm"
                variant="secondary"
                isDisabled={move.isPending}
                onPress={() => move.mutate({ advance })}
              >
                {t(label)}
              </Button>
            ))}
          </div>

          <form onSubmit={setTime} className="flex items-end gap-2" noValidate>
            <TextField className="min-w-0 flex-1" value={setValue} onChange={setTyped} isDisabled={move.isPending}>
              <Label>{t("setTime")}</Label>
              <Input type="datetime-local" />
            </TextField>
            <Button type="submit" size="sm" variant="primary" isDisabled={!setValue || move.isPending}>
              {t("setTimeSubmit")}
            </Button>
          </form>

          <div aria-live="polite" className="text-sm">
            {move.isPending && <p className="text-muted">{t("runningDue")}</p>}
            {movedTo && <p className="font-semibold">{t("movedTo", { time: formatMyt(movedTo, locale) })}</p>}
          </div>
          {failure && (
            <Alert status="danger">
              <Alert.Indicator />
              <Alert.Content>
                <Alert.Description>{failure}</Alert.Description>
              </Alert.Content>
            </Alert>
          )}

          <Separator />
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">{t("resetTitle")}</p>
            <ResetDemo compact />
          </div>

          <Separator />
          <nav aria-label={t("linksTitle")}>
            <ul className="flex flex-col gap-0.5">
              {DEMO_LINKS.map((l) => (
                <li key={l.href}>
                  <a
                    href={`${rootOrigin}${l.href}`}
                    className="block rounded-[calc(var(--radius)*0.75)] px-2 py-2 text-sm text-foreground/80 hover:bg-default hover:text-foreground"
                  >
                    {tNav(l.label)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </section>
      )}
      <Button
        size="sm"
        variant="primary"
        className="wg-demo-button"
        aria-expanded={open}
        aria-controls="demo-panel"
        onPress={() => setOpen(!open)}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          aria-hidden
        >
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5V12l3 2" />
        </svg>
        <span>{t("panelOpen")}</span>
        {now && <span className="hidden font-normal md:inline">{formatMyt(now, locale)}</span>}
      </Button>
    </div>
  );
}
