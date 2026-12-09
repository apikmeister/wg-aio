"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { api, dataOrThrow } from "@/lib/api/browser";
import { ManagerPin, PasswordChange, Preferences } from "./forms";
import { PROFILE_KEY } from "./queries";
import type { StaffProfile } from "./queries";
import { Sessions } from "./sessions";

export function ProfileScreen() {
  const t = useTranslations("profile");
  const profile = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/admin/profile")),
  });

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {profile.data ? <Loaded profile={profile.data} /> : <QueryState query={profile} />}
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
      <Sessions site="admin" sessions={profile.sessions} profileKey={PROFILE_KEY} />
      <PasswordChange site="admin" profileKey={PROFILE_KEY} />
      <Preferences site="admin" me={profile.me} profileKey={PROFILE_KEY} />
      {profile.managerPin && <ManagerPin isSet={profile.managerPin.set} />}
    </>
  );
}
