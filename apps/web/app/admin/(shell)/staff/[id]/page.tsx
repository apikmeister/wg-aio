import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { StaffDetail } from "@/components/staff/staff-detail";
import { devInboxHref, serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("staff"))("memberTitle") };
}

export default async function StaffMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StaffDetail id={id} inboxHref={devInboxHref(serverEnv())} />;
}
