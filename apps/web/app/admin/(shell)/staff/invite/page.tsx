import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffInvite } from "@/components/staff/staff-invite";
import { BackLink } from "@/components/staff/widgets";
import { devInboxHref, serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("inviteTitle") };
}

export default async function StaffInvitePage() {
  const t = await getTranslations("staff");
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <BackLink />
        <h1 className="wg-display text-2xl font-bold">{t("inviteTitle")}</h1>
        <p className="max-w-prose text-sm text-muted">{t("inviteLead")}</p>
      </div>
      <StaffInvite inboxHref={devInboxHref(serverEnv())} />
    </div>
  );
}
