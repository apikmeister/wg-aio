"use client";

import { useId, useState } from "react";
import { Button, Checkbox, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/problem-state";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm } from "@/lib/format";
import type { AdminJob, CheckInJob, WorkLine } from "@/lib/jobs";
import { checkInKey } from "./queries";

type Custom = { customDescription: string; priceSen: number; durationMin: number };
type Draft = { serviceIds: string[]; quotationLineIds: string[]; custom: Custom[] };

const draftOf = (lines: WorkLine[]): Draft => ({
  serviceIds: lines.flatMap((l) => (l.serviceId ? [l.serviceId] : [])),
  quotationLineIds: lines.flatMap((l) => (l.quotationLineId ? [l.quotationLineId] : [])),
  custom: lines.flatMap((l) =>
    !l.serviceId && !l.quotationLineId && l.customDescription
      ? [{ customDescription: l.customDescription, priceSen: l.priceSen, durationMin: l.durationMin }]
      : [],
  ),
});

const digits = (v: string) => v.replace(/[^\d.]/g, "");

// staff type a custom line's price in ringgit; it goes to the server in sen like every amount
const toSen = (rm: string) => Math.round(Number(digits(rm)) * 100);

export function AgreedWorkEditor({ data, onDirty }: { data: CheckInJob; onDirty: (dirty: boolean) => void }) {
  const t = useTranslations("checkIn");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const headingId = useId();
  const work = data.job.agreedWork;
  const [draft, setDraftState] = useState<Draft>(() => draftOf(work.lines));
  const [dirty, setDirtyState] = useState(false);
  const [extra, setExtra] = useState({ description: "", price: "", minutes: "" });

  const setDraft = (next: Draft) => {
    setDraftState(next);
    setDirtyState(true);
    onDirty(true);
  };

  const save = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.PUT("/api/admin/jobs/{id}/agreed-work", {
          params: { path: { id: data.job.id } },
          body: {
            lines: [
              ...draft.serviceIds.map((serviceId) => ({ serviceId })),
              ...draft.quotationLineIds.map((quotationLineId) => ({ quotationLineId })),
              ...draft.custom,
            ],
          },
        }),
      ),
    onSuccess: (saved) => {
      const job = saved as AdminJob;
      queryClient.setQueryData<CheckInJob>(checkInKey(data.job.id), (old) => (old ? { ...old, job } : old));
      setDraftState(draftOf(job.agreedWork.lines));
      setDirtyState(false);
      onDirty(false);
    },
  });

  const toggle = (id: string, on: boolean) =>
    setDraft({ ...draft, serviceIds: on ? [...draft.serviceIds, id] : draft.serviceIds.filter((s) => s !== id) });

  const canAdd = extra.description.trim() !== "" && digits(extra.price) !== "" && digits(extra.minutes) !== "";
  const addLine = () => {
    setDraft({
      ...draft,
      custom: [
        ...draft.custom,
        {
          customDescription: extra.description.trim(),
          priceSen: toSen(extra.price),
          durationMin: Math.round(Number(digits(extra.minutes))),
        },
      ],
    });
    setExtra({ description: "", price: "", minutes: "" });
  };

  const editable = work.status === "proposed" && data.job.step === "checked_in";
  const problem = save.isError ? problemInfo(save.error) : null;
  const problemText = problem && t.has(`problems.${problem.slug}`) ? t(`problems.${problem.slug}`) : undefined;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} className="wg-display text-lg font-bold">
          {t("agreedWork")}
        </h2>
        <span className="text-sm text-muted">{t("version", { version: work.version })}</span>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-semibold">{t("services")}</span>
        <ul className="flex flex-col gap-2">
          {data.services.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3">
              <Checkbox
                isSelected={draft.serviceIds.includes(s.id)}
                isDisabled={!editable}
                onChange={(on) => toggle(s.id, on)}
              >
                <Checkbox.Content>
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Label>{localName(s.name, locale)}</Label>
                </Checkbox.Content>
              </Checkbox>
              <span className="text-sm tabular-nums text-muted">{formatRm(s.priceSen, locale)}</span>
            </li>
          ))}
        </ul>
      </div>

      {draft.custom.length > 0 && (
        <ul className="flex flex-col gap-2">
          {draft.custom.map((c, i) => (
            <li key={`${c.customDescription}-${i}`} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{c.customDescription}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabular-nums">{formatRm(c.priceSen, locale)}</span>
                {editable && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t("removeLine", { line: c.customDescription })}
                    onPress={() => setDraft({ ...draft, custom: draft.custom.filter((_, j) => j !== i) })}
                  >
                    {t("remove")}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem_6rem_auto] sm:items-end">
          <TextField value={extra.description} onChange={(description) => setExtra({ ...extra, description })}>
            <Label>{t("extraWork")}</Label>
            <Input autoComplete="off" placeholder={t("extraWorkHint")} />
          </TextField>
          <TextField value={extra.price} onChange={(price) => setExtra({ ...extra, price })}>
            <Label>{t("price")}</Label>
            <Input inputMode="decimal" autoComplete="off" />
          </TextField>
          <TextField value={extra.minutes} onChange={(minutes) => setExtra({ ...extra, minutes })}>
            <Label>{t("minutes")}</Label>
            <Input inputMode="numeric" autoComplete="off" />
          </TextField>
          <Button variant="secondary" isDisabled={!canAdd} onPress={addLine}>
            {t("addLine")}
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-1 border-t border-separator pt-3">
        <div className="flex items-baseline justify-between gap-3 text-sm text-muted">
          <span>{t("bookedTotal")}</span>
          <span className="tabular-nums">{formatRm(work.bookedTotalSen, locale)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="font-semibold">{t("total")}</span>
          <span className="wg-display text-2xl font-bold tabular-nums">{formatRm(work.totalSen, locale)}</span>
        </div>
        {dirty && <p className="text-sm text-muted">{t("unsaved")}</p>}
      </div>

      {problem && <ProblemAlert problem={problem} text={problemText} />}
      {editable && (
        <Button
          variant="secondary"
          className="self-start"
          isDisabled={!dirty || draft.serviceIds.length + draft.quotationLineIds.length + draft.custom.length === 0}
          isPending={save.isPending}
          onPress={() => save.mutate()}
        >
          {t("save")}
        </Button>
      )}
    </section>
  );
}
