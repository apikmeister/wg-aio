import type { ReactNode } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { DemoNav } from "@/components/demo/demo-nav";
import { ThemeToggle } from "@/components/theme";
import { Wordmark } from "@/components/wordmark";
import { serverEnv } from "@/lib/server/env";

export default async function DemoLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("demo");
  const { demoMode } = serverEnv();
  return (
    <>
      <header className="border-b border-separator bg-surface">
        <div
          className={`mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 ${demoMode ? "pt-3 pb-1" : "py-3"}`}
        >
          <Link href="/" className="min-w-0 inline-flex items-center pointer-coarse:min-h-11">
            <Wordmark name={t("brand")} marks={["detailing", "wheelersgate"]} />
          </Link>
          <ThemeToggle />
        </div>
        {demoMode && <DemoNav />}
      </header>
      {children}
    </>
  );
}
