import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";
import { requireMe } from "@/lib/server/backend";

// phone-first: one centred column, also on a laptop
export default async function MemberShell({ children }: { children: ReactNode }) {
  await requireMe("club");
  const t = await getTranslations("app");
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
      <header className="flex items-center justify-between gap-2 px-4 py-3">
        <Wordmark name={t("club")} />
        <div className="flex items-center gap-1">
          <ThemeToggle />
          <div className="w-auto">
            <SignOutButton site="club" />
          </div>
        </div>
      </header>
      <main className="flex flex-1 flex-col gap-4 px-4 pb-8">{children}</main>
    </div>
  );
}
