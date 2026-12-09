import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CareReminderSettings } from "@/components/admin/settings/care-reminder";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings.areas.careReminder"))("title") };
}

export default function CareReminderPage() {
  return <CareReminderSettings />;
}
