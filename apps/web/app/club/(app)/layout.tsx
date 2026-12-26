import type { ReactNode } from "react";
import { ClubHeader, ClubMain } from "@/components/club/nav";
import { requireMe } from "@/lib/server/backend";

export default async function MemberShell({ children }: { children: ReactNode }) {
  await requireMe("club");
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 flex-col md:max-w-5xl">
      <ClubHeader />
      <ClubMain>{children}</ClubMain>
    </div>
  );
}
