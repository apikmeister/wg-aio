import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TodayScreen } from "@/components/job-lists/today-screen";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("jobLists"))("todayTitle") };
}

export default async function TodayPage({ searchParams }: { searchParams: Promise<{ branch?: string | string[] }> }) {
  const [{ branch }, me] = await Promise.all([searchParams, requireMe("admin")]);
  return (
    <TodayScreen branch={typeof branch === "string" ? branch : undefined} detailer={me.staff?.role === "detailer"} />
  );
}
