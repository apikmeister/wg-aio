import type { ReactNode } from "react";
import { ClubBottomNav, ClubHeader } from "@/components/club/nav";
import { requireMe } from "@/lib/server/backend";

// phone-first: one centred column, also on a laptop
export default async function MemberShell({ children }: { children: ReactNode }) {
  await requireMe("club");
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col">
      <ClubHeader />
      <main id="main" tabIndex={-1} className="flex flex-1 flex-col gap-5 px-4 pb-6">
        {children}
      </main>
      <ClubBottomNav />
    </div>
  );
}
