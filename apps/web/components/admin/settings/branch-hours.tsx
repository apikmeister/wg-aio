"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { BranchPicker } from "@/components/admin/branch-picker";
import { QueryState } from "@/components/problem-state";
import { EmptyState } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import type { Json } from "@/lib/club";
import { AreaSave, AreaScreen, CellField, ScrollTable, TickBox, td, th, useNamed } from "./area";

type View = Json<"/api/admin/settings/branch-hours", "get">;
type Hours = View["hours"][number];
type Day = { open: boolean; opensAt: string; closesAt: string };

const KEY = ["admin", "settings", "branch-hours"] as const;
// the week as Malaysia reads it, Monday first
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const dayOf = (h: Hours): Day => ({
  open: h.opensAt !== null,
  opensAt: h.opensAt ?? "",
  closesAt: h.closesAt ?? "",
});

// 1 January 2023 was a Sunday, so the weekday counts on from it
export function useWeekdayName() {
  const locale = useLocale();
  const format = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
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
  const [branchId, setBranchId] = useState(view.branches[0]!.id);
  const [days, setDays] = useState(() => view.hours.map(dayOf));

  const save = useMutation({
    mutationFn: (sent: Day[]) =>
      dataOrThrow(
        api.PUT("/api/admin/settings/branch-hours", {
          body: {
            hours: view.hours.map((h, i) => {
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
  });
  const invalid = problemFields(
    save.error,
    view.hours.flatMap((_, i) => [`hours.${i}.opensAt`, `hours.${i}.closesAt`]),
  );
  const change = (i: number, next: Partial<Day>) =>
    setDays((all) => all.map((d, j) => (j === i ? { ...d, ...next } : d)));

  const branch = view.branches.find((b) => b.id === branchId)!;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(days);
  };

  return (
    <form aria-label={t("areas.branchHours.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      {view.branches.length > 1 && (
        <BranchPicker
          label={t("branch")}
          value={branchId}
          onChange={setBranchId}
          branches={view.branches.map((b) => ({ id: b.id, name: named(b) }))}
        />
      )}
      <ScrollTable label={t("branchHours.table", { branch: named(branch) })}>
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
            const i = view.hours.findIndex((h) => h.branchId === branchId && h.weekday === weekday);
            if (i < 0) return null;
            const d = days[i]!;
            const day = dayName(weekday);
            return (
              <tr key={weekday}>
                <th scope="row" className={`${td} text-left font-medium`}>
                  {day}
                </th>
                <td className={td}>
                  <TickBox
                    label={t("branchHours.openOn", { day })}
                    isSelected={d.open}
                    onChange={(open) => change(i, { open })}
                  />
                </td>
                {d.open ? (
                  <>
                    <td className={td}>
                      <CellField
                        label={t("branchHours.opensOn", { day })}
                        value={d.opensAt}
                        onChange={(opensAt) => change(i, { opensAt })}
                        invalid={invalid.includes(`hours.${i}.opensAt`)}
                        type="time"
                      />
                    </td>
                    <td className={td}>
                      <CellField
                        label={t("branchHours.closesOn", { day })}
                        value={d.closesAt}
                        onChange={(closesAt) => change(i, { closesAt })}
                        invalid={invalid.includes(`hours.${i}.closesAt`)}
                        type="time"
                      />
                    </td>
                  </>
                ) : (
                  <td colSpan={2} className={`${td} text-muted`}>
                    {t("branchHours.closed")}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
      <AreaSave area="branchHours" saving={save} />
    </form>
  );
}
