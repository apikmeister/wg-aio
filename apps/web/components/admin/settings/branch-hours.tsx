"use client";

import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { intlLocale } from "@/lib/format";
import { WEEK } from "@/lib/opening";
import {
  AreaSave,
  AreaScreen,
  CellField,
  ScrollTable,
  TickBox,
  td,
  th,
  updateAt,
  useBranchChoice,
  useNamed,
  HeldWhile,
} from "./area";
import { changesOf } from "./unsaved";

type View = Json<"/api/admin/settings/branch-hours", "get">;
type Hours = View["hours"][number];
type Day = { open: boolean; opensAt: string; closesAt: string };

const KEY = ["admin", "settings", "branch-hours"] as const;
const TIMES = ["opensAt", "closesAt"];

const dayOf = (h: Hours): Day => ({
  open: h.opensAt !== null,
  opensAt: h.opensAt ?? "",
  closesAt: h.closesAt ?? "",
});

// every Branch's whole week; a weekday with nothing stored shows as closed, and saving stores it
const weekOf = (view: View): Hours[] =>
  view.branches.flatMap((b) =>
    [0, 1, 2, 3, 4, 5, 6].map(
      (weekday) =>
        view.hours.find((h) => h.branchId === b.id && h.weekday === weekday) ?? {
          branchId: b.id,
          weekday,
          opensAt: null,
          closesAt: null,
        },
    ),
  );

// 1 January 2023 was a Sunday, so the weekday counts on from it
function useWeekdayName() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "long", timeZone: "UTC" });
  return (weekday: number) => format.format(new Date(Date.UTC(2023, 0, 1 + weekday)));
}

export function BranchHoursSettings() {
  const t = useTranslations("settings");
  const query = useQuery({ queryKey: KEY, queryFn: () => dataOrThrow(api.GET("/api/admin/settings/branch-hours")) });
  return (
    <AreaScreen area="branchHours">
      {!query.data ? (
        <QueryState query={query} />
      ) : query.data.branches.length === 0 ? (
        <EmptyState title={t("noBranches")} />
      ) : (
        <HoursForm view={query.data} />
      )}
    </AreaScreen>
  );
}

function HoursForm({ view }: { view: View }) {
  const t = useTranslations("settings");
  const named = useNamed();
  const dayName = useWeekdayName();
  const queryClient = useQueryClient();
  const week = useMemo(() => weekOf(view), [view]);
  const [days, setDays] = useState(() => week.map(dayOf));
  const showDay = (d: Day) =>
    d.open ? t("branchHours.hours", { opens: d.opensAt, closes: d.closesAt }) : t("branchHours.closed");
  const changes = changesOf(
    week.map((h, i) => ({
      key: String(i),
      where: named(view.branches.find((b) => b.id === h.branchId)!),
      label: dayName(h.weekday),
      was: dayOf(h),
      now: days[i]!,
    })),
    showDay,
  );
  // every Branch's week goes in one Save, so the Branches with edits are marked in the picker
  const unsaved = [...new Set(changes.map((c) => week[Number(c.key)]!.branchId))];
  const choice = useBranchChoice(view.branches, unsaved);

  const save = useMutation({
    mutationFn: (sent: Day[]) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/branch-hours", {
          body: {
            hours: week.map((h, i) => {
              const d = sent[i]!;
              return { ...h, opensAt: d.open ? d.opensAt : null, closesAt: d.open ? d.closesAt : null };
            }),
          },
        }),
      ),
    onSuccess: (saved) => {
      setDays(saved.hours.map(dayOf));
      queryClient.setQueryData(KEY, { ...view, hours: saved.hours });
    },
    onError: (error) => choice.showRefused(error, "hours", week, TIMES),
  });
  const invalid = problemFields(
    save.error,
    week.flatMap((_, i) => TIMES.map((f) => `hours.${i}.${f}`)),
  );
  const change = (i: number, next: Partial<Day>) => setDays((all) => updateAt(all, i, next));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(days);
  };

  return (
    <form aria-label={t("areas.branchHours.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        {choice.picker}
        <ScrollTable stack label={t("branchHours.table", { branch: named(choice.branch) })}>
          <thead>
            <tr>
              <th scope="col" className={th}>
                {t("branchHours.day")}
              </th>
              <th scope="col" className={th}>
                {t("branchHours.open")}
              </th>
              <th scope="col" className={th}>
                {t("branchHours.opens")}
              </th>
              <th scope="col" className={th}>
                {t("branchHours.closes")}
              </th>
            </tr>
          </thead>
          <tbody>
            {WEEK.map((weekday) => {
              const i = week.findIndex((h) => h.branchId === choice.branchId && h.weekday === weekday);
              const d = days[i]!;
              const day = dayName(weekday);
              return (
                <tr key={weekday} className="grid-cols-2 items-center">
                  <th scope="row" className={`${td} text-left font-medium`}>
                    {day}
                  </th>
                  <td className={`${td} max-sm:justify-self-end`}>
                    <TickBox
                      label={t("branchHours.openOn", { day })}
                      phoneLabel={t("branchHours.open")}
                      isSelected={d.open}
                      onChange={(open) => change(i, { open })}
                    />
                  </td>
                  {d.open ? (
                    <>
                      <td data-label={t("branchHours.opens")} className={td}>
                        <CellField
                          label={t("branchHours.opensOn", { day })}
                          changed={d.opensAt !== dayOf(week[i]!).opensAt}
                          value={d.opensAt}
                          onChange={(opensAt) => change(i, { opensAt })}
                          invalid={invalid.includes(`hours.${i}.opensAt`)}
                          type="time"
                        />
                      </td>
                      <td data-label={t("branchHours.closes")} className={td}>
                        <CellField
                          label={t("branchHours.closesOn", { day })}
                          changed={d.closesAt !== dayOf(week[i]!).closesAt}
                          value={d.closesAt}
                          onChange={(closesAt) => change(i, { closesAt })}
                          invalid={invalid.includes(`hours.${i}.closesAt`)}
                          type="time"
                        />
                      </td>
                    </>
                  ) : (
                    <td colSpan={2} className={`${td} col-span-2 text-muted`}>
                      {t("branchHours.closed")}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </ScrollTable>
      </HeldWhile>
      <AreaSave area="branchHours" saving={save} changes={changes} />
    </form>
  );
}
