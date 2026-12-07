import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CheckInScreen } from "@/components/check-in/check-in-screen";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";
import { isUuid } from "@/lib/uuid";

type Search = Record<string, string | string[] | undefined>;

const CHECKS_IN = ["owner", "branch_manager", "front_desk"];

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("checkIn"))("title") };
}

export default async function CheckInPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireMe("admin");
  // a courtesy: the backend refuses every check-in call from other roles anyway
  if (!me.staff || !CHECKS_IN.includes(me.staff.role)) {
    return <EmptyState title={(await getTranslations("checkIn"))("refused")} />;
  }
  const { job } = await searchParams;
  return <CheckInScreen job={typeof job === "string" && isUuid(job) ? job : undefined} />;
}
