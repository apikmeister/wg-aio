import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DevInbox } from "@/components/demo/dev-inbox";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("demo"))("inboxTitle") };
}

export default async function DevInboxPage() {
  if (!serverEnv().demoMode) notFound();
  const t = await getTranslations("demo");
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-bold">{t("inboxTitle")}</h1>
        <p className="max-w-prose text-muted">{t("inboxLead")}</p>
      </div>
      <DevInbox />
    </main>
  );
}
