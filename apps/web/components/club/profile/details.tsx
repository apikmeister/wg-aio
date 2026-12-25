"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem } from "@/components/problem-state";
import { Choice } from "@/components/staff/widgets";
import { Done } from "@/components/states";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import { CLUB_PROFILE_KEY } from "@/lib/club";
import type { ClubProfile } from "@/lib/club";
import { LOCALES } from "@/lib/prefs";
import type { Locale } from "@/lib/prefs";

// the Customer's own name
export function Details({ profile }: { profile: ClubProfile }) {
  const t = useTranslations("club.profile.details");
  const queryClient = useQueryClient();
  const [name, setName] = useState(profile.name);

  const save = useMutation({
    mutationFn: () =>
      dataOrThrow(api.PUT("/api/club/profile", { body: { name, messageLanguage: profile.messageLanguage } })),
    onSuccess: (saved) => {
      queryClient.setQueryData(CLUB_PROFILE_KEY, saved);
      setName(saved.name);
    },
  });
  const nameRefused = problemFields(save.error, ["name"]).length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Panel title={t("title")} live={false}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={name} onChange={setName} isInvalid={nameRefused}>
          <Label>{t("name")}</Label>
          <Input autoComplete="name" />
          <FieldError>{t("nameRule")}</FieldError>
        </TextField>
        {!nameRefused && <ScreenProblem error={save.error} messages="club.profile.details" />}
        {save.isSuccess && <Done>{t("saved")}</Done>}
        <Button type="submit" variant="primary" className="self-start" isPending={save.isPending}>
          {t("save")}
        </Button>
      </form>
    </Panel>
  );
}

// the language every WhatsApp to them goes out in; it sits with the screen language and saves the same way, at once
export function MessageLanguage({ profile }: { profile: ClubProfile }) {
  const t = useTranslations("club.profile.details");
  const tLanguage = useTranslations("language");
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (messageLanguage: Locale) =>
      dataOrThrow(api.PUT("/api/club/profile", { body: { name: profile.name, messageLanguage } })),
    onSuccess: (saved) => queryClient.setQueryData(CLUB_PROFILE_KEY, saved),
  });
  return (
    <div className="flex flex-col gap-1">
      <Choice<Locale>
        label={t("messageLanguage")}
        value={save.isPending && save.variables ? save.variables : profile.messageLanguage}
        isDisabled={save.isPending}
        onChange={(language) => save.mutate(language)}
        options={LOCALES.map((l) => ({ value: l, label: tLanguage(l) }))}
      />
      <p className="text-xs text-muted">{t("messageLanguageHint")}</p>
      <ScreenProblem error={save.error} messages="club.profile.details" />
      {save.isSuccess && <Done>{t("saved")}</Done>}
    </div>
  );
}
