"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import { numberOf } from "@/lib/format";
import { AreaSave, AreaScreen, CellField, HeldWhile } from "./area";
import { changesOf } from "./unsaved";

const KEY = ["admin", "settings", "care-reminder"] as const;

export function CareReminderSettings() {
  const query = useQuery({
    queryKey: KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/settings/care-reminder")),
  });
  return (
    <AreaScreen area="careReminder">
      {query.data ? <CareReminderForm months={query.data.months} /> : <QueryState query={query} rows={1} />}
    </AreaScreen>
  );
}

function CareReminderForm({ months }: { months: number }) {
  const t = useTranslations("settings");
  const queryClient = useQueryClient();
  const [value, setValue] = useState(String(months));
  const save = useMutation({
    mutationFn: (sent: number) => dataOrThrow(api.PUT("/api/admin/settings/care-reminder", { body: { months: sent } })),
    onSuccess: (saved) => {
      setValue(String(saved.months));
      queryClient.setQueryData(KEY, saved);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(numberOf(value));
  };
  const changes = changesOf(
    [{ key: "months", label: t("careReminder.months"), was: String(months), now: value.trim() }],
    (v) => v,
  );

  return (
    <form aria-label={t("areas.careReminder.title")} onSubmit={submit} noValidate className="flex flex-col gap-4">
      <HeldWhile saving={save.isPending}>
        <CellField
          label={t("careReminder.months")}
          value={value}
          onChange={setValue}
          invalid={problemFields(save.error, ["months"]).length > 0}
          type="number"
          step={1}
          showLabel
          changed={changes.length > 0}
          className="max-w-xs"
        />
      </HeldWhile>
      <AreaSave area="careReminder" saving={save} changes={changes} />
    </form>
  );
}
