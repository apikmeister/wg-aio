import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffDetail } from "@/components/staff/staff-detail";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("listTitle") };
}

export default async function StaffMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const env = serverEnv();
  return <StaffDetail id={id} inboxHref={env.demoMode ? `${env.origins.root}/demo/inbox` : null} />;
}
