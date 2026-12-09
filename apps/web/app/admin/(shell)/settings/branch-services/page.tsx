import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { BranchServicesSettings } from "@/components/admin/settings/branch-services";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.branchServices"))("title") };
}

export default function BranchServicesPage() {
  return <BranchServicesSettings />;
}
