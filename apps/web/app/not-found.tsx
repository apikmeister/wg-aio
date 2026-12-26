import { buttonVariants } from "@heroui/styles";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { NotFoundPage } from "@/components/not-found";

// the last resort; each site's own 404 sits inside its shell
export default async function NotFound() {
  const t = await getTranslations("states");
  return (
    <main id="main" tabIndex={-1} className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <NotFoundPage title={t("notFoundTitle")} body={t("notFoundBody")}>
        <Link href="/" className={`${buttonVariants({ variant: "primary" })} min-h-11`}>
          {t("goHome")}
        </Link>
      </NotFoundPage>
    </main>
  );
}
