import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ClubBackLink, ClubBottomNav } from "@/components/club/nav";
import { MemberPrefs } from "@/components/club/prefs";
import { Wordmark } from "@/components/wordmark";
import { requireMe } from "@/lib/server/backend";

// phone-first: one centred column, also on a laptop
export default async function MemberShell({ children }: { children: ReactNode }) {
  await requireMe("club");
  const t = await getTranslations("app");
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
      <header className="flex flex-col gap-2 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <Wordmark name={t("club")} />
          <MemberPrefs />
        </div>
        <ClubBackLink />
      </header>
      <main className="flex flex-1 flex-col gap-5 px-4 pb-6">{children}</main>
      <ClubBottomNav />
    </div>
  );
}
