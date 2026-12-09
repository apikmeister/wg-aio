import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BranchHoursSettings } from "@/components/admin/settings/branch-hours";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.branchHours"))("title") };
}

export default function BranchHoursPage() {
  return <BranchHoursSettings />;
}
