"use client";

import { useState } from "react";
import { Button, Chip } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Panel } from "@/components/jobs/panel";
import { ScreenProblem } from "@/components/problem-state";
import { useSignedOut } from "@/components/sign-out-button";
import { api, dataOrThrow } from "@/lib/api/browser";
import { formatMyt } from "@/lib/demo-time";
import { deviceName } from "@/lib/device-name";
import type { SignedInSite } from "@/lib/site";
import type { LoginSession } from "./queries";

const revoke = (site: SignedInSite, id: string) => {
  const params = { params: { path: { id } } };
  return site === "club"
    ? api.POST("/api/club/profile/sessions/{id}/revoke", params)
    : api.POST("/api/admin/profile/sessions/{id}/revoke", params);
};

const signOutEverywhere = (site: SignedInSite) =>
  site === "club" ? api.POST("/api/club/auth/sign-out-everywhere") : api.POST("/api/admin/auth/sign-out-everywhere");

// this site's sessions of the Login; the current one ends with the page's own Sign out
export function Sessions({
  site,
  sessions,
  profileKey,
}: {
  site: SignedInSite;
  sessions: LoginSession[];
  profileKey: QueryKey;
}) {
  const t = useTranslations("profile.sessions");
  const locale = useLocale();
  const queryClient = useQueryClient();
  const signedOut = useSignedOut();
  const [asking, setAsking] = useState(false);

  const end = useMutation({
    mutationFn: async (session: LoginSession) => {
      await dataOrThrow(revoke(site, session.id));
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: profileKey }),
  });
  const everywhere = useMutation({
    mutationFn: () => dataOrThrow(signOutEverywhere(site)),
    onSuccess: signedOut,
  });
  const busy = end.isPending || everywhere.isPending;

  return (
    <Panel title={t("title")} body={t(site === "club" ? "clubLead" : "lead")} live={false}>
      <ul aria-label={t("title")} className="flex flex-col gap-2">
        {sessions.map((s) => (
          <li
            key={s.id}
            className="flex flex-col gap-2 rounded-[var(--radius)] border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium break-words">
                  {deviceName(s.device, (browser, os) => t("device", { browser, os })) ?? t("unknownDevice")}
                </span>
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
            {!s.current && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 self-start sm:self-center"
                isDisabled={busy}
                isPending={end.isPending && end.variables?.id === s.id}
                onPress={() => end.mutate(s)}
              >
                {t("end")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ScreenProblem error={end.error ?? everywhere.error} messages="profile.sessions" />
      <div className="flex flex-col items-start gap-1 border-t border-separator pt-3">
        <p className="text-xs text-muted">{t(site === "club" ? "clubEverywhereLead" : "everywhereLead")}</p>
        {asking ? (
          <div role="group" aria-label={t("everywhereAsk")} className="flex flex-col gap-2">
            <p className="text-sm font-semibold">{t("everywhereAsk")}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                size="sm"
                isDisabled={busy}
                isPending={everywhere.isPending}
                onPress={() => everywhere.mutate()}
              >
                {t("everywhereYes")}
              </Button>
              <Button autoFocus variant="ghost" size="sm" isDisabled={busy} onPress={() => setAsking(false)}>
                {t("everywhereNo")}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="danger-soft" size="sm" isDisabled={busy} onPress={() => setAsking(true)}>
            {t("everywhere")}
          </Button>
        )}
      </div>
    </Panel>
  );
}
