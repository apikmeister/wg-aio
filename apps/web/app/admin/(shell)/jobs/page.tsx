import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { JobsScreen } from "@/components/job-lists/jobs-screen";
import { requireMe } from "@/lib/server/backend";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("jobs") };
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<{ branch?: string | string[] }> }) {
  const [{ branch }, me] = await Promise.all([searchParams, requireMe("admin")]);
  return (
    <JobsScreen branch={typeof branch === "string" ? branch : undefined} detailer={me.staff?.role === "detailer"} />
  );
}
