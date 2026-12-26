import { getTranslations } from "next-intl/server";
import { PageSkeleton } from "@/components/states";

export default async function Loading() {
  const t = await getTranslations("states");
  return (
    <main id="main" tabIndex={-1} className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <PageSkeleton label={t("loading")} />
    </main>
  );
}
