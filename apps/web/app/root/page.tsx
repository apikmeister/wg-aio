import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/states";
import { serverEnv } from "@/lib/server/env";

export default async function PublicHome() {
  const t = await getTranslations("root");
  const { origins } = serverEnv();
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-8 px-4 py-10">
      <section className="flex flex-col gap-4">
        <h1 className="wg-display max-w-2xl text-4xl leading-tight font-extrabold text-balance sm:text-5xl">
          {t("heading")}
        </h1>
        <p className="max-w-prose text-muted">{t("lead")}</p>
        <div className="flex flex-wrap gap-3">
          <a
            href={origins.club}
            className="rounded-[var(--radius)] bg-accent px-5 py-2.5 font-semibold text-accent-foreground"
          >
            {t("memberApp")}
          </a>
          <a href={origins.admin} className="rounded-[var(--radius)] border border-border px-5 py-2.5 font-semibold">
            {t("adminPortal")}
          </a>
        </div>
      </section>
      <EmptyState title={t("emptyTitle")} body={t("emptyBody")} />
    </main>
  );
}
