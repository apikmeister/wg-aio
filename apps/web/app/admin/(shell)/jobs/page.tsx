import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { HydrationBoundary } from "@tanstack/react-query";
import { JobsScreen } from "@/components/job-lists/jobs-screen";
import { jobFilterFrom } from "@/lib/job-filter";
import { backendFor, requireMe } from "@/lib/server/backend";
import { jobsFill, prefetched } from "@/lib/server/prefetch";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("nav"))("jobs") };
}

export default async function JobsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const filter = jobFilterFrom(await searchParams);
  const me = await requireMe("admin");
  const detailer = me.staff?.role === "detailer";
  // the server refuses a Detailer's search, so the screen never asks for one
  const asked = detailer ? { ...filter, q: undefined } : filter;
  const state = await prefetched(jobsFill(await backendFor("admin"), asked));
  return (
    <HydrationBoundary state={state}>
      <JobsScreen filter={filter} detailer={detailer} />
    </HydrationBoundary>
  );
}
