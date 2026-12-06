import type { ReactNode } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { InstallHint } from "@/components/install-hint";

export const metadata: Metadata = {
  manifest: "/assets/club.webmanifest",
  appleWebApp: { capable: true, title: "WG Club", statusBarStyle: "default" },
};

export default async function ClubLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("app");
  return (
    <>
      <InstallHint app={t("club")} />
      {children}
    </>
  );
}
