import type { Metadata } from "next";
import { buttonVariants } from "@heroui/styles";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CARS_HREF } from "@/lib/public-site";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("public.showroom"))("goneTitle") };
}

// sold and taken down, or a link that was never a car
export default async function CarNotFound() {
  const t = await getTranslations("public.showroom");
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col items-start gap-4">
      <h1 className="wg-display text-3xl font-semibold text-balance">{t("goneTitle")}</h1>
      <p className="max-w-prose text-pretty text-muted">{t("goneBody")}</p>
      <Link href={CARS_HREF} className={`${buttonVariants({ variant: "primary" })} mt-2 min-h-11`}>
        {t("allCars")}
      </Link>
    </div>
  );
}
