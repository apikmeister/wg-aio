"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem } from "@/components/problem-state";
import { usePasswordRule } from "@/components/sign-in/password-from-link";
import { Choice } from "@/components/staff/widgets";
import { useTheme } from "@/components/theme";
import { api, dataOrThrow } from "@/lib/api/browser";
import { LANG_COOKIE, LOCALES, isLocale, writePrefCookie } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";
import { PROFILE_KEY } from "./queries";
import type { StaffProfile } from "./queries";

function Done({ children }: { children: string }) {
  return (
    <p role="status" className="text-sm font-semibold">
      {children}
    </p>
  );
}

export function PasswordChange() {
  const t = useTranslations("profile.password");
  const passwordRule = usePasswordRule();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");

  const change = useMutation({
    mutationFn: () =>
      dataOrThrow(api.PUT("/api/admin/profile/password", { body: { currentPassword: current, newPassword: next } })),
    onSuccess: () => {
      setCurrent("");
      setNext("");
      // the other sessions are gone now
      void queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
    },
  });
  const rule = change.isError ? passwordRule(change.error, "newPassword") : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  return (
    <Panel title={t("title")} body={t("lead")} live={false}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={current} onChange={setCurrent}>
          <Label>{t("current")}</Label>
          <Input type="password" autoComplete="current-password" />
        </TextField>
        <TextField value={next} onChange={setNext} isInvalid={!!rule}>
          <Label>{t("new")}</Label>
          <Input type="password" autoComplete="new-password" />
          {rule ? <FieldError>{rule}</FieldError> : <Description>{t("hint")}</Description>}
        </TextField>
        {!rule && <ScreenProblem error={change.error} messages="profile.password" />}
        {change.isSuccess && <Done>{t("changed")}</Done>}
        <Button
          type="submit"
          variant="primary"
          className="self-start"
          isPending={change.isPending}
          isDisabled={!current || !next}
        >
          {t("change")}
        </Button>
      </form>
    </Panel>
  );
}

// shows what is on screen; a save goes to the Login first, then the cookies follow for the next first paint
export function Preferences() {
  const t = useTranslations("profile.prefs");
  const tTheme = useTranslations("theme");
  const tLanguage = useTranslations("language");
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { theme, setTheme } = useTheme();

  const save = useMutation({
    mutationFn: (body: { uiLanguage: Locale } | { theme: Theme }) =>
      dataOrThrow(api.PUT("/api/admin/profile/preferences", { body })),
    onSuccess: (saved) => {
      writePrefCookie(LANG_COOKIE, saved.uiLanguage);
      setTheme(saved.theme);
      queryClient.setQueryData<StaffProfile>(PROFILE_KEY, (p) => p && { ...p, me: saved });
      if (saved.uiLanguage !== locale) router.refresh();
    },
  });

  return (
    <Panel title={t("title")} live={false}>
      <Choice<Theme>
        label={t("theme")}
        value={theme}
        isDisabled={save.isPending}
        onChange={(picked) => save.mutate({ theme: picked })}
        options={(["light", "dark"] as const).map((v) => ({ value: v, label: tTheme(v) }))}
      />
      <Choice<Locale>
        label={t("language")}
        value={isLocale(locale) ? locale : null}
        isDisabled={save.isPending}
        onChange={(uiLanguage) => save.mutate({ uiLanguage })}
        options={LOCALES.map((l) => ({ value: l, label: tLanguage(l) }))}
      />
      {save.isError && (
        <p role="alert" className="text-sm text-danger">
          {t("failed")}
        </p>
      )}
    </Panel>
  );
}

// password re-entry first; the server refuses the PIN without it
export function ManagerPin({ isSet }: { isSet: boolean }) {
  const t = useTranslations("profile.pin");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      await dataOrThrow(api.POST("/api/admin/auth/reauth", { body: { password } }));
      await dataOrThrow(api.PUT("/api/admin/profile/pin", { body: { pin } }));
    },
    onSuccess: () => {
      setPassword("");
      setPin("");
      void queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <Panel title={t("title")} body={t("lead")} live={false}>
      <p className="text-sm font-medium">{t(isSet ? "set" : "notSet")}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={password} onChange={setPassword}>
          <Label>{t("password")}</Label>
          <Input type="password" autoComplete="current-password" />
        </TextField>
        <TextField value={pin} onChange={setPin}>
          <Label>{t("newPin")}</Label>
          <Input type="password" inputMode="numeric" autoComplete="off" className="max-w-40" />
          <Description>{t("pinHint")}</Description>
        </TextField>
        <ScreenProblem error={save.error} messages="profile.pin" />
        {save.isSuccess && <Done>{t("saved")}</Done>}
        <Button
          type="submit"
          variant="primary"
          className="self-start"
          isPending={save.isPending}
          isDisabled={!password || !pin}
        >
          {t(isSet ? "change" : "setPin")}
        </Button>
      </form>
    </Panel>
  );
}
