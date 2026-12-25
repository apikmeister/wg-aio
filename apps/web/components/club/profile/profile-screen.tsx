"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { QueryState } from "@/components/problem-state";
import { PasswordChange, Preferences } from "@/components/profile/forms";
import { Sessions } from "@/components/profile/sessions";
import { SignOutButton } from "@/components/sign-out-button";
import { CardsSkeleton } from "@/components/states";
import { api, dataOrThrow } from "@/lib/api/browser";
import { CLUB_PROFILE_KEY } from "@/lib/club";
import type { ClubProfile } from "@/lib/club";
import { Details, MessageLanguage } from "./details";
import { EmailChange } from "./email";
import { PhoneChange } from "./phone";

export function MemberProfileScreen() {
  const t = useTranslations("club.profile");
  const tStates = useTranslations("states");
  const profile = useQuery({
    queryKey: CLUB_PROFILE_KEY,
    queryFn: () => dataOrThrow(api.GET("/api/club/profile")),
  });

  return (
    <>
      <h1 className="wg-display text-2xl font-bold">{t("title")}</h1>
      {profile.data ? (
        <Loaded profile={profile.data} />
      ) : (
        <QueryState
          query={profile}
          skeleton={<CardsSkeleton label={tStates("loading")} heights={["h-40", "h-32", "h-28", "h-28", "h-40"]} />}
        />
      )}
    </>
  );
}

function Loaded({ profile }: { profile: ClubProfile }) {
  return (
    <>
      <Details profile={profile} />
      <Preferences site="club" me={profile.me} profileKey={CLUB_PROFILE_KEY}>
        <MessageLanguage profile={profile} />
      </Preferences>
      <PhoneChange phone={profile.phone} />
      <EmailChange profile={profile} />
      <PasswordChange site="club" hasPassword={profile.hasPassword} profileKey={CLUB_PROFILE_KEY} />
      <Sessions site="club" sessions={profile.sessions} profileKey={CLUB_PROFILE_KEY} />
      <div className="self-start">
        <SignOutButton site="club" />
      </div>
    </>
  );
}
