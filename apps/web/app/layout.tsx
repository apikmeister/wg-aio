import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Archivo, Noto_Sans_SC } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { QueryProvider } from "@/components/query-provider";
import { DemoBanner, SiteFooter } from "@/components/site-chrome";
import { ThemeProvider } from "@/components/theme";
import { themeClasses } from "@/lib/prefs";
import { currentMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";
import { currentSite, currentTheme } from "@/lib/server/request";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-archivo" });
const notoSc = Noto_Sans_SC({ preload: false, variable: "--font-noto-sc" });

export async function generateMetadata(): Promise<Metadata> {
  const site = await currentSite();
  const t = await getTranslations("app");
  const name = t(site);
  return {
    title: { default: name, template: `%s · ${name}` },
    robots: { index: false, follow: false },
    icons: { icon: "/assets/icon.svg" },
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const site = await currentSite();
  const theme = await currentTheme(site);
  const locale = await getLocale();
  const { demoMode } = serverEnv();
  const signedIn = (await currentMe(site)) !== null;

  return (
    <html
      lang={locale}
      className={`${themeClasses(theme, site)} ${archivo.variable} ${notoSc.variable}`}
      data-demo={demoMode ? "true" : undefined}
      suppressHydrationWarning
    >
      <body className="flex min-h-dvh flex-col bg-background text-foreground antialiased">
        <NextIntlClientProvider>
          <ThemeProvider initial={theme}>
            <QueryProvider>
              {demoMode && <DemoBanner />}
              <div className="flex flex-1 flex-col">{children}</div>
              <SiteFooter languageMenu={!signedIn} />
            </QueryProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
