"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Description, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { NewPasswordField, usePasswordFailure } from "@/components/passwords";
import { ScreenProblem } from "@/components/problem-state";
import { useApplySavedPrefs } from "@/components/saved-prefs";
import { Choice } from "@/components/staff/widgets";
import { Done } from "@/components/states";
import { useTheme } from "@/components/theme";
import { api, dataOrThrow, problemFields } from "@/lib/api/browser";
import { SIX_DIGITS } from "@/lib/format";
import { LOCALES } from "@/lib/prefs";
import type { Locale, Theme } from "@/lib/prefs";
import type { SignedInSite } from "@/lib/site";
import { PROFILE_KEY } from "./queries";
import type { StaffMe } from "./queries";

type PasswordBody = { currentPassword?: string; newPassword: string };

const savePassword = (site: SignedInSite, body: PasswordBody) =>
  site === "club" ? api.PUT("/api/club/profile/password", { body }) : api.PUT("/api/admin/profile/password", { body });

// a Login with no password yet sets one without a current one
export function PasswordChange({
  site,
  hasPassword = true,
  profileKey,
}: {
  site: SignedInSite;
  hasPassword?: boolean;
  profileKey: QueryKey;
}) {
  const t = useTranslations("profile.password");
  const passwordFailure = usePasswordFailure();
  const queryClient = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");

  const change = useMutation({
    mutationFn: async () => {
      await dataOrThrow(
        savePassword(site, hasPassword ? { currentPassword: current, newPassword: next } : { newPassword: next }),
      );
      return { first: !hasPassword };
    },
    onSuccess: () => {
      setCurrent("");
      setNext("");
      // the other sessions are gone now
      void queryClient.invalidateQueries({ queryKey: profileKey });
    },
  });
  const failure = passwordFailure(change.error, "newPassword");

  const submit = (e: FormEvent) => {
    e.preventDefault();
    change.mutate();
  };

  return (
    <Panel title={t("title")} body={t(hasPassword ? "lead" : "setLead")} live={false}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        {hasPassword && (
          <TextField value={current} onChange={setCurrent}>
            <Label>{t("current")}</Label>
            <Input type="password" autoComplete="current-password" />
          </TextField>
        )}
        <NewPasswordField label={t("new")} value={next} onChange={setNext} failure={failure} />
        {!failure && <ScreenProblem error={change.error} messages="profile.password" />}
        {change.data && <Done>{t(change.data.first ? "set" : "changed")}</Done>}
        <Button
          type="submit"
          variant="primary"
          className="self-start"
          isPending={change.isPending}
          isDisabled={(hasPassword && !current) || !next}
        >
          {t(hasPassword ? "change" : "setPassword")}
        </Button>
      </form>
    </Panel>
  );
}

type PrefsBody = { uiLanguage: Locale } | { theme: Theme };

const savePrefs = (site: SignedInSite, body: PrefsBody) =>
  site === "club"
    ? api.PUT("/api/club/profile/preferences", { body })
    : api.PUT("/api/admin/profile/preferences", { body });

// marks what the Login has saved; on admin the sidebar switch may have painted this browser the other way
export function Preferences({ site, me, profileKey }: { site: SignedInSite; me: StaffMe; profileKey: QueryKey }) {
  const t = useTranslations("profile.prefs");
  const tTheme = useTranslations("theme");
  const tLanguage = useTranslations("language");
  const queryClient = useQueryClient();
  const { theme: painted } = useTheme();
  const apply = useApplySavedPrefs();

  const save = useMutation({
    mutationFn: (body: PrefsBody) => dataOrThrow(savePrefs(site, body)),
    onSuccess: (saved) => {
      queryClient.setQueryData<{ me: StaffMe }>(profileKey, (p) => p && { ...p, me: saved });
      apply(saved);
    },
  });

  return (
    <Panel title={t("title")} live={false}>
      <Choice<Theme>
        label={t("theme")}
        value={me.theme}
        isDisabled={save.isPending}
        onChange={(theme) => save.mutate({ theme })}
        options={(["light", "dark"] as const).map((v) => ({ value: v, label: tTheme(v) }))}
      />
      {site === "admin" && painted !== me.theme && (
        <div className="flex flex-col items-start gap-2">
          <p className="text-sm text-muted">{t("differs")}</p>
          <Button
            variant="secondary"
            size="sm"
            isDisabled={save.isPending}
            onPress={() => save.mutate({ theme: painted })}
          >
            {t("keep", { theme: tTheme(painted) })}
          </Button>
        </div>
      )}
      <Choice<Locale>
        label={t("language")}
        value={me.uiLanguage}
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

// the PIN's shape is checked here first, so a typo doesn't spend one of the password tries
export function ManagerPin({ isSet }: { isSet: boolean }) {
  const t = useTranslations("profile.pin");
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [pin, setPin] = useState("");
  const [badShape, setBadShape] = useState(false);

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
  const pinRefused = badShape || problemFields(save.error, ["pin"]).length > 0;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const fits = SIX_DIGITS.test(pin);
    setBadShape(!fits);
    if (fits) save.mutate();
  };

  return (
    <Panel title={t("title")} body={t("lead")} live={false}>
      <p className="text-sm font-medium">{t(isSet ? "set" : "notSet")}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={password} onChange={setPassword}>
          <Label>{t("password")}</Label>
          <Input type="password" autoComplete="current-password" />
        </TextField>
        <TextField value={pin} onChange={setPin} isInvalid={pinRefused}>
          <Label>{t("newPin")}</Label>
          <Input type="password" inputMode="numeric" autoComplete="off" className="max-w-40" />
          {pinRefused ? <FieldError>{t("rule")}</FieldError> : <Description>{t("rule")}</Description>}
        </TextField>
        {!pinRefused && <ScreenProblem error={save.error} messages="profile.pin" />}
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
