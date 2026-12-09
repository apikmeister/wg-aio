import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";

// the smaller public pages: back to the home page, and the theme switch
export default async function PublicPagesLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("app");
  return (
    <>
      <header className="border-b border-separator bg-background">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 md:px-6">
          <Link href="/" className="min-w-0">
            <Wordmark name={t("root")} />
          </Link>
          <ThemeToggle />
        </div>
      </header>
      {children}
    </>
  );
}
