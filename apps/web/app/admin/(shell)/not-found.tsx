import { buttonVariants } from "@heroui/styles";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { NotFoundPage } from "@/components/not-found";
import { homeLinkFor } from "@/lib/nav";
import { requireMe } from "@/lib/server/backend";

// inside the sidebar, with a way back to wherever this Staff member starts
export default async function AdminNotFound() {
  const me = await requireMe("admin");
  const t = await getTranslations();
  const home = me.staff ? homeLinkFor(me.staff.role) : { label: "dashboard", href: "/" };
  return (
    <NotFoundPage title={t("states.notFoundTitle")} body={t("states.notFoundBody")}>
      <Link href={home.href} className={`${buttonVariants({ variant: "primary" })} min-h-11`}>
        {t("states.goTo", { page: t(`nav.${home.label}` as "nav.dashboard") })}
      </Link>
    </NotFoundPage>
  );
}
