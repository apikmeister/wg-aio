import { useId } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("roadmap"))("title") };
}

export default function RoadmapPage() {
  if (!serverEnv().demoMode) notFound();
  return <Roadmap />;
}

const GROUPS = ["return", "real", "control", "technical"] as const;

function Roadmap() {
  const t = useTranslations("roadmap");
  const id = useId();
  return (
    <main id="main" tabIndex={-1} className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-4 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-bold">{t("title")}</h1>
        <p className="max-w-prose text-muted">{t("lead")}</p>
      </div>
      <section aria-labelledby={id} className="flex flex-col gap-8">
        <h2 id={id} className="wg-display text-xl font-semibold">
          {t("phase2")}
        </h2>
        {GROUPS.map((group) => (
          <div key={group} className="flex flex-col gap-2">
            <h3 className="text-lg font-semibold">{t(`groups.${group}.title`)}</h3>
            <ul className="divide-y divide-separator border-y border-separator">
              {(t.raw(`groups.${group}.items`) as { name: string; gain: string }[]).map(({ name, gain }) => (
                <li key={name} className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-2">
                  <span className="font-medium">{name}</span>
                  <span className="text-sm text-pretty text-muted">{gain}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </main>
  );
}
