"use client";

import { Button, Chip } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { ProblemState, ScreenProblem } from "@/components/problem-state";
import { useSignedOut } from "@/components/sign-out-button";
import { PageSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { ManagerPin, PasswordChange, Preferences } from "./forms";
import { PROFILE_KEY } from "./queries";
import type { StaffProfile, StaffSession } from "./queries";

export function ProfileScreen() {
  const t = useTranslations("profile");
  const tStates = useTranslations("states");
  const profile = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/profile")),
  });

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {profile.isPending ? (
        <PageSkeleton label={tStates("loading")} />
      ) : profile.isError ? (
        <ProblemState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <Loaded profile={profile.data} />
      )}
    </div>
  );
}

function Loaded({ profile }: { profile: StaffProfile }) {
  const tRoles = useTranslations("roles");
  const { staff } = profile.me;
  return (
    <>
      {staff && (
        <div className="flex flex-col gap-0.5">
          <p className="wg-display text-lg font-semibold break-words">{staff.displayName}</p>
          <p className="text-sm text-muted">{tRoles(staff.role)}</p>
        </div>
      )}
      <Sessions sessions={profile.sessions} />
      <PasswordChange />
      <Preferences />
      {profile.managerPin && <ManagerPin isSet={profile.managerPin.set} />}
    </>
  );
}

function Sessions({ sessions }: { sessions: StaffSession[] }) {
  const t = useTranslations("profile.sessions");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const signedOut = useSignedOut();

  const end = useMutation({
    mutationFn: async (session: StaffSession) => {
      await dataOrThrow(api.POST("/api/admin/profile/sessions/{id}/revoke", { params: { path: { id: session.id } } }));
      return session;
    },
    onSuccess: (session) => {
      if (session.current) signedOut();
      else void queryClient.invalidateQueries({ queryKey: PROFILE_KEY });
    },
  });
  const everywhere = useMutation({
    mutationFn: () => dataOrThrow(api.POST("/api/admin/auth/sign-out-everywhere")),
    onSuccess: signedOut,
  });
  const busy = end.isPending || everywhere.isPending;

  return (
    <Panel title={t("title")} body={t("lead")} live={false}>
      <ul aria-label={t("title")} className="flex flex-col gap-2">
        {sessions.map((s) => (
          <li
            key={s.id}
            className="flex flex-col gap-2 rounded-[var(--radius)] border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium break-all">{s.device ?? t("unknownDevice")}</span>
                {s.current && (
                  <Chip size="sm" variant="soft" color="accent">
                    {t("this")}
                  </Chip>
                )}
              </div>
              <p className="text-xs text-muted">
                {t("signedInAt", { time: formatMyt(s.createdAt, locale) })} ·{" "}
                {t("lastActive", { time: formatMyt(s.lastSeenAt, locale) })}
              </p>
            </div>
            <Button
              variant={s.current ? "secondary" : "outline"}
              size="sm"
              className="shrink-0 self-start sm:self-center"
              isDisabled={busy}
              isPending={end.isPending && end.variables?.id === s.id}
              onPress={() => end.mutate(s)}
            >
              {t(s.current ? "signOut" : "end")}
            </Button>
          </li>
        ))}
      </ul>
      <ScreenProblem error={end.error ?? everywhere.error} messages="profile.sessions" />
      <div className="flex flex-col items-start gap-1 border-t border-separator pt-3">
        <Button
          variant="danger-soft"
          size="sm"
          isDisabled={busy}
          isPending={everywhere.isPending}
          onPress={() => everywhere.mutate()}
        >
          {t("everywhere")}
        </Button>
        <p className="text-xs text-muted">{t("everywhereLead")}</p>
      </div>
    </Panel>
  );
}
