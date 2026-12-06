import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/states";

export default async function NotFound() {
  const t = await getTranslations("states");
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <EmptyState
        title={t("notFoundTitle")}
        body={t("notFoundBody")}
        action={
          <Link href="/" className="text-sm font-semibold underline underline-offset-4">
            {t("goHome")}
          </Link>
        }
      />
    </main>
  );
}
