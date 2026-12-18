import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { JobsScreen } from "@/components/job-lists/jobs-screen";
import { jobFilterFrom } from "@/lib/job-filter";
import { requireMe } from "@/lib/server/backend";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("jobs") };
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [search, me] = await Promise.all([searchParams, requireMe("admin")]);
  return <JobsScreen filter={jobFilterFrom(search)} detailer={me.staff?.role === "detailer"} />;
}
