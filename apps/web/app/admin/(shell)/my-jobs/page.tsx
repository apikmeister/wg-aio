import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MyJobsScreen } from "@/components/my-jobs/my-jobs-screen";
import { EmptyState } from "@/components/states";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("myJobs") };
}

export default async function MyJobsPage() {
  const me = await requireMe("admin");
  // a courtesy: the backend only ever lists the signed-in Detailer's own Jobs
  if (me.staff?.role !== "detailer") {
    return <EmptyState title={(await getTranslations("myJobs"))("detailersOnly")} />;
  }
  return <MyJobsScreen />;
}
