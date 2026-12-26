"use client";

import { useId, useState } from "react";
import { Button, Checkbox, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { api, dataOrThrow } from "@/lib/api/browser";
import { localName } from "@/lib/club";
import { formatRm } from "@/lib/format";
import { lineName } from "@/lib/jobs";
import type { AdminJob, CheckInJob, WorkLine } from "@/lib/jobs";
import { useFocusWhen } from "@/lib/focus";
import { ScreenProblem } from "@/components/problem-state";
import { checkInKey } from "./queries";

// work typed in at the counter, with no Service or Quotation behind it
type OtherWork = { customDescription: string; priceSen: number; durationMin: number };
type Draft = { serviceIds: string[]; quoted: WorkLine[]; otherWork: OtherWork[] };

const draftOf = (lines: WorkLine[]): Draft => ({
  serviceIds: lines.flatMap((l) => (l.serviceId ? [l.serviceId] : [])),
  quoted: lines.filter((l) => l.quotationLineId),
  otherWork: lines.flatMap((l) =>
    !l.serviceId && !l.quotationLineId && l.customDescription
      ? [{ customDescription: l.customDescription, priceSen: l.priceSen, durationMin: l.durationMin }]
      : [],
  ),
});

// ticking a Service and unticking it again leaves nothing to save
const keyOf = (d: Draft) =>
  JSON.stringify([[...d.serviceIds].sort(), d.quoted.map((l) => l.quotationLineId).sort(), d.otherWork]);

const NO_OTHER_WORK = { description: "", price: "", minutes: "" };
const amount = (v: string) => v.replace(/[^\d.]/g, "");

// staff type the price in ringgit; it goes to the server in sen like every amount
const toSen = (rm: string) => Math.round(Number(amount(rm)) * 100);

export function AgreedWorkEditor({
  data,
  onDirty,
  current,
}: {
  data: CheckInJob;
  onDirty: (dirty: boolean) => void;
  current: boolean;
}) {
  const t = useTranslations("checkIn");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const headingId = useId();
  const heading = useFocusWhen(current);
  const work = data.job.agreedWork;
  const [draft, setDraftState] = useState<Draft>(() => draftOf(work.lines));
  const dirty = keyOf(draft) !== keyOf(draftOf(work.lines));
  const [newOtherWork, setNewOtherWork] = useState(NO_OTHER_WORK);

  const setDraft = (next: Draft) => {
    setDraftState(next);
    onDirty(keyOf(next) !== keyOf(draftOf(work.lines)));
  };

  const save = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.PUT("/api/admin/jobs/{id}/agreed-work", {
          params: { path: { id: data.job.id } },
          body: {
            lines: [
              ...draft.serviceIds.map((serviceId) => ({ serviceId })),
              ...draft.quoted.flatMap((l) => (l.quotationLineId ? [{ quotationLineId: l.quotationLineId }] : [])),
              ...draft.otherWork,
            ],
          },
        }),
      ),
    onSuccess: (saved) => {
      const job = saved as AdminJob;
      queryClient.setQueryData<CheckInJob>(checkInKey(data.job.id), (old) => (old ? { ...old, job } : old));
      setDraftState(draftOf(job.agreedWork.lines));
      onDirty(false);
    },
  });

  const toggle = (id: string, on: boolean) =>
    setDraft({ ...draft, serviceIds: on ? [...draft.serviceIds, id] : draft.serviceIds.filter((s) => s !== id) });

  const canAdd =
    newOtherWork.description.trim() !== "" &&
    amount(newOtherWork.price) !== "" &&
    newOtherWork.minutes.replace(/\D/g, "") !== "";
  const addOtherWork = () => {
    const added = {
      customDescription: newOtherWork.description.trim(),
      priceSen: toSen(newOtherWork.price),
      durationMin: Number(newOtherWork.minutes.replace(/\D/g, "")),
    };
    setDraft({ ...draft, otherWork: [...draft.otherWork, added] });
    setNewOtherWork(NO_OTHER_WORK);
  };

  // quoted work and other work, each with the price the server gave it or the one typed in
  const lines = [
    ...draft.quoted.map((l, i) => ({
      key: `q-${l.quotationLineId}`,
      name: lineName(l, locale),
      priceSen: l.priceSen,
      remove: () => setDraft({ ...draft, quoted: draft.quoted.filter((_, j) => j !== i) }),
    })),
    ...draft.otherWork.map((o, i) => ({
      key: `o-${i}-${o.customDescription}`,
      name: o.customDescription,
      priceSen: o.priceSen,
      remove: () => setDraft({ ...draft, otherWork: draft.otherWork.filter((_, j) => j !== i) }),
    })),
  ];

  // what the server will make of it: catalogue Services at this Size Class's price, the rest as listed
  const servicePrice = (id: string) =>
    data.services.find((s) => s.id === id)?.priceSen ?? work.lines.find((l) => l.serviceId === id)?.priceSen ?? 0;
  const newTotal = [...draft.serviceIds.map(servicePrice), ...lines.map((l) => l.priceSen)].reduce((a, b) => a + b, 0);

  const editable = work.status === "proposed" && data.job.step === "checked_in";
  // a new version starts the list again, so a change made mid-save would be lost
  const locked = !editable || save.isPending;
  const empty = draft.serviceIds.length + draft.quoted.length + draft.otherWork.length === 0;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-[var(--radius)] border border-border bg-surface p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} ref={heading} tabIndex={-1} className="wg-display text-lg font-bold">
          {t("agreedWork")}
        </h2>
        <span className="text-sm text-muted">{t("version", { version: work.version })}</span>
      </div>

      {editable ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">{t("services")}</span>
          <ul className="flex flex-col gap-2">
            {data.services.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3">
                <Checkbox
                  isSelected={draft.serviceIds.includes(s.id)}
                  isDisabled={locked}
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
      ) : (
        <ul className="flex flex-col gap-2">
          {work.lines.map((l, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words">{lineName(l, locale)}</span>
              <span className="shrink-0 tabular-nums">{formatRm(l.priceSen, locale)}</span>
            </li>
          ))}
        </ul>
      )}

      {editable && lines.length > 0 && (
        <ul className="flex flex-col gap-2">
          {lines.map((l) => (
            <li key={l.key} className="flex items-center justify-between gap-3">
              <span className="min-w-0 break-words">{l.name}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span className="tabular-nums">{formatRm(l.priceSen, locale)}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t("removeLine", { line: l.name })}
                  isDisabled={locked}
                  onPress={l.remove}
                >
                  {t("remove")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {editable && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem_6rem_auto] sm:items-end">
          <TextField
            value={newOtherWork.description}
            isDisabled={locked}
            onChange={(description) => setNewOtherWork({ ...newOtherWork, description })}
          >
            <Label>{t("otherWork")}</Label>
            <Input autoComplete="off" placeholder={t("otherWorkHint")} />
          </TextField>
          <TextField
            value={newOtherWork.price}
            isDisabled={locked}
            onChange={(price) => setNewOtherWork({ ...newOtherWork, price })}
          >
            <Label>{t("price")}</Label>
            <Input inputMode="decimal" autoComplete="off" />
          </TextField>
          <TextField
            value={newOtherWork.minutes}
            isDisabled={locked}
            onChange={(minutes) => setNewOtherWork({ ...newOtherWork, minutes })}
          >
            <Label>{t("minutes")}</Label>
            <Input inputMode="numeric" autoComplete="off" />
          </TextField>
          <Button variant="secondary" isDisabled={!canAdd || locked} onPress={addOtherWork}>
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
          <span className="font-semibold">{t(dirty ? "newTotal" : "total")}</span>
          <span className="wg-display text-2xl font-bold tabular-nums">
            {formatRm(dirty ? newTotal : work.totalSen, locale)}
          </span>
        </div>
        {dirty && <p className="text-sm text-muted">{t("unsaved")}</p>}
      </div>

      <ScreenProblem messages="checkIn" error={save.error} />
      {editable && (
        <Button
          variant="secondary"
          className="self-start"
          isDisabled={!dirty || empty}
          isPending={save.isPending}
          onPress={() => save.mutate()}
        >
          {t("save")}
        </Button>
      )}
    </section>
  );
}
