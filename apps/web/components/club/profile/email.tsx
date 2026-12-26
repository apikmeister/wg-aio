"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { Button, Chip, FieldError, Input, Label, TextField } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem, useProblemText } from "@/components/problem-state";
import { Done } from "@/components/states";
import { api, dataOrThrow, problemInfo } from "@/lib/api/browser";
import { CLUB_PROFILE_KEY } from "@/lib/club";
import type { ClubProfile } from "@/lib/club";

// the answer is the same whoever holds the address; the email moves only once its link is opened
export function EmailChange({ profile }: { profile: ClubProfile }) {
  const t = useTranslations("club.profile.email");
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [serverAsked, setServerAsked] = useState(false);
  const askPassword = profile.hasPassword || serverAsked;

  const send = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/api/club/profile/email", {
          body: askPassword ? { email: email.trim(), password } : { email: email.trim() },
        }),
      ),
    onSuccess: () => {
      setEmail("");
      setPassword("");
      void queryClient.invalidateQueries({ queryKey: CLUB_PROFILE_KEY });
    },
    onError: (e) => {
      if (problemInfo(e).slug === "reauth-required") setServerAsked(true);
    },
  });

  const problemText = useProblemText("club.profile.email");
  const problem = send.error ? problemInfo(send.error) : null;
  const wrongEmail = problem?.slug === "validation";
  const wrongPassword = problem?.slug === "wrong-password" || problem?.slug === "reauth-required";
  // a refused field stops being wrong once it's changed
  const change = (set: (value: string) => void) => (value: string) => {
    set(value);
    if (send.isError) send.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };

  return (
    <Panel title={t("title")} live={false}>
      {profile.email ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold break-all">{profile.email.address}</p>
          <Chip size="sm" variant="soft" color={profile.email.verified ? "success" : "warning"}>
            {t(profile.email.verified ? "verified" : "notVerified")}
          </Chip>
        </div>
      ) : (
        <p className="text-sm">{t("none")}</p>
      )}
      {profile.pendingEmail && (
        <p className="text-sm break-words text-muted">{t("pending", { email: profile.pendingEmail })}</p>
      )}
      <p className="text-sm text-muted">{t(askPassword ? "leadWithPassword" : "lead")}</p>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <TextField value={email} onChange={change(setEmail)} isInvalid={wrongEmail}>
          <Label>{t(profile.email ? "newEmail" : "email")}</Label>
          <Input type="email" inputMode="email" autoComplete="email" />
          <FieldError>{problem && problemText(problem)}</FieldError>
        </TextField>
        {askPassword && (
          <TextField value={password} onChange={change(setPassword)} isInvalid={wrongPassword}>
            <Label>{t("password")}</Label>
            <Input type="password" autoComplete="current-password" />
            <FieldError>{problem && problemText(problem)}</FieldError>
          </TextField>
        )}
        {!wrongEmail && !wrongPassword && <ScreenProblem error={send.error} messages="club.profile.email" />}
        {send.isSuccess && <Done>{t("sent")}</Done>}
        <Button
          type="submit"
          variant="secondary"
          className="self-start"
          isPending={send.isPending}
          isDisabled={!email.trim() || (askPassword && !password)}
        >
          {t("send")}
        </Button>
      </form>
    </Panel>
  );
}
