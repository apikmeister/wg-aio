import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { TodayScreen } from "@/components/job-lists/today-screen";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("jobLists"))("todayTitle") };
}

export default function TodayPage() {
  return <TodayScreen />;
}
