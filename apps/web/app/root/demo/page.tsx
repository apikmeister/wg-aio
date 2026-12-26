import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { DemoHub } from "@/components/demo/demo-hub";
import { ResetDemo } from "@/components/demo/reset-demo";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("demo"))("hubTitle") };
}

export default async function DemoHubPage() {
  const { demoMode, origins } = serverEnv();
  if (!demoMode) notFound();
  const t = await getTranslations("demo");
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-bold">{t("hubTitle")}</h1>
        <p className="max-w-prose text-muted">{t("hubLead")}</p>
      </div>
      <DemoHub origins={{ club: origins.club, admin: origins.admin }} />
      <section className="flex flex-col gap-2 rounded-[var(--radius)] border border-border bg-surface p-5">
        <h2 className="wg-display text-lg font-semibold">{t("resetTitle")}</h2>
        <ResetDemo />
      </section>
    </main>
  );
}
