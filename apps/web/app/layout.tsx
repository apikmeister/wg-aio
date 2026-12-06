import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Archivo, Noto_Sans_SC } from "next/font/google";
import { headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { DemoPanel } from "@/components/demo/demo-panel";
import { QueryProvider } from "@/components/query-provider";
import { DemoBanner, SiteFooter } from "@/components/site-chrome";
import { ThemeProvider } from "@/components/theme";
import { themeClasses } from "@/lib/prefs";
import { currentMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";
import { currentSite, currentTheme } from "@/lib/server/request";
import { GATE_HEADER } from "@/lib/site";
import "./globals.css";

const archivo = Archivo({ subsets: ["latin", "latin-ext"], axes: ["wdth"], variable: "--font-archivo" });
const notoSc = Noto_Sans_SC({ preload: false, variable: "--font-noto-sc" });

const ROBOTS = { index: false, follow: false };
const onGate = async () => (await headers()).get(GATE_HEADER) === "1";

export async function generateMetadata(): Promise<Metadata> {
  const site = await currentSite();
  // the gate names nothing and shows no logo
  if (await onGate()) return { title: (await getTranslations("gate"))("title"), robots: ROBOTS };
  const t = await getTranslations("app");
  const name = t(site);
  return {
    title: { default: name, template: `%s · ${name}` },
    robots: ROBOTS,
    icons: { icon: "/assets/icon.svg" },
  };
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const site = await currentSite();
  const theme = await currentTheme(site);
  const locale = await getLocale();
  const { demoMode } = serverEnv();
  const gate = await onGate();
  const signedIn = !gate && (await currentMe(site)) !== null;

  return (
    <html
      lang={locale}
      className={`${themeClasses(theme, site)} ${archivo.variable} ${notoSc.variable}`}
      data-demo={demoMode ? "true" : undefined}
      suppressHydrationWarning
    >
      <body
        className={`flex min-h-dvh flex-col bg-background text-foreground antialiased ${demoMode && !gate ? "pb-16" : ""}`}
      >
        <NextIntlClientProvider>
          <ThemeProvider initial={theme}>
            <QueryProvider>
              {demoMode && !gate && <DemoBanner />}
              <div className="flex flex-1 flex-col">{children}</div>
              {!gate && <SiteFooter languageMenu={!signedIn} />}
              {demoMode && !gate && <DemoPanel />}
            </QueryProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
