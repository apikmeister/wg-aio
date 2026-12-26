"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { Button, Description, Input, Label, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ScreenProblem } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { ChangeList, LeaveGuard } from "./unsaved";
import type { Change } from "./unsaved";

type Saving = {
  password: string;
  setPassword: (password: string) => void;
  error: unknown;
  isPending: boolean;
  isSuccess?: boolean;
};

// the password first, then the save; the server only takes a settings change within minutes of it
export function useSaveWithPassword<V, T>({
  save,
  onSaved,
  onError,
}: {
  save: (sent: V) => Promise<T>;
  onSaved: (saved: T) => void;
  onError?: (error: unknown) => unknown;
}) {
  const [password, setPassword] = useState("");
  const mutation = useMutation({
    mutationFn: async (sent: V) => {
      await dataOrThrow(api.POST("/api/admin/auth/reauth", { body: { password } }));
      return save(sent);
    },
    onSuccess: (saved) => {
      setPassword("");
      onSaved(saved);
    },
    ...(onError ? { onError } : {}),
  });
  return { ...mutation, password, setPassword };
}

// the password, what went wrong, then the button; a part's own words for a problem come before the shared ones
export function PasswordSave({
  saving,
  messages,
  label,
  changes,
  children,
}: {
  saving: Saving;
  messages: string;
  label: string;
  // left out where every Save is new, as with publishing Booking Terms
  changes?: Change[];
  children?: ReactNode;
}) {
  const t = useTranslations("settings");
  const dirty = changes ? changes.length > 0 : true;
  return (
    <>
      {changes && <LeaveGuard dirty={dirty && !saving.isPending} />}
      {changes && !(saving.isSuccess && !dirty) && <ChangeList changes={changes} />}
      <TextField
        value={saving.password}
        onChange={saving.setPassword}
        isDisabled={saving.isPending}
        className="max-w-sm"
      >
        <Label>{t("password")}</Label>
        <Input type="password" autoComplete="current-password" />
        <Description>{t("passwordHint")}</Description>
      </TextField>
      <ScreenProblem error={saving.error} messages={[messages, "settings"]} />
      {children}
      <Button
        type="submit"
        variant="primary"
        className="self-start"
        isPending={saving.isPending}
        isDisabled={!saving.password || !dirty || !!changes?.some((c) => c.bad)}
      >
        {label}
      </Button>
    </>
  );
}
