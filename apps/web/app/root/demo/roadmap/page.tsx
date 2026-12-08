import { useId } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import { COMPANIES } from "@/lib/companies";
import { serverEnv } from "@/lib/server/env";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("roadmap"))("title") };
}

export default function RoadmapPage() {
  if (!serverEnv().demoMode) notFound();
  return <Roadmap />;
}

function Roadmap() {
  const t = useTranslations("roadmap");
  const tFooter = useTranslations("footer");
  const id = useId();
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-10 px-4 py-10">
      <div className="flex flex-col gap-2">
        <h1 className="wg-display text-3xl font-bold">{t("title")}</h1>
        <p className="max-w-prose text-muted">{t("lead")}</p>
      </div>
      <section aria-labelledby={id} className="flex flex-col gap-4">
        <h2 id={id} className="wg-display text-xl font-semibold">
          {t("phase2")}
        </h2>
        <ul className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {(t.raw("items") as string[]).map((item) => (
            <li key={item} className="flex gap-3 border-b border-separator pb-3">
              <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
              {item}
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-col gap-1 border-t border-separator pt-6">
        <p className="wg-display text-lg font-semibold">{tFooter("credit")}</p>
        <p className="text-sm text-muted">{COMPANIES.join(" · ")}</p>
      </div>
    </main>
  );
}
