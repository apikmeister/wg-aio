import { buttonVariants } from "@heroui/styles";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { NotFoundPage } from "@/components/not-found";

export default async function ClubNotFound() {
  const t = await getTranslations();
  return (
    <NotFoundPage title={t("states.notFoundTitle")} body={t("states.notFoundBody")}>
      <Link href="/" className={`${buttonVariants({ variant: "primary" })} min-h-11 w-full`}>
        {t("states.goTo", { page: t("club.nav.home") })}
      </Link>
    </NotFoundPage>
  );
}
