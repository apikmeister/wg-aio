import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";

export default async function DemoLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("app");
  return (
    <>
      <header className="border-b border-separator bg-surface">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Link href="/" className="min-w-0 inline-flex items-center pointer-coarse:min-h-11">
            <Wordmark name={t("root")} marks={["detailing", "wheelersgate"]} />
          </Link>
          <ThemeToggle />
        </div>
      </header>
      {children}
    </>
  );
}
