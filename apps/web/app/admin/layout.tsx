import type { ReactNode } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { InstallHint } from "@/components/install-hint";

export const metadata: Metadata = {
  manifest: "/assets/admin.webmanifest",
  appleWebApp: { capable: true, title: "WG Admin", statusBarStyle: "black" },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("app");
  return (
    <>
      <InstallHint app={t("admin")} />
      {children}
    </>
  );
}
