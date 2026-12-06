import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { StaffInvite } from "@/components/staff/staff-invite";
import { requireMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("inviteTitle") };
}

export default async function StaffInvitePage() {
  const me = await requireMe("admin");
  const env = serverEnv();
  const t = await getTranslations("staff");
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <Link href="/staff" className="self-start text-sm text-muted hover:underline">
          {t("back")}
        </Link>
        <h1 className="wg-display text-2xl font-bold">{t("inviteTitle")}</h1>
        <p className="max-w-prose text-sm text-muted">{t("inviteLead")}</p>
      </div>
      {/* a Branch Manager invites into their own Branch; the server checks it */}
      <StaffInvite
        ownBranchId={me.staff?.branchId ?? null}
        inboxHref={env.demoMode ? `${env.origins.root}/demo/inbox` : null}
      />
    </div>
  );
}
