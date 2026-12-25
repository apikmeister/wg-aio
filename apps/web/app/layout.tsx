import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Archivo, Noto_Sans_SC } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { QueryProvider } from "@/components/query-provider";
import { DemoBanner, SiteFooter } from "@/components/site-chrome";
import { ThemeProvider } from "@/components/theme";
import { FOLLOW_PHONE_THEME, defaultTheme, themeClasses } from "@/lib/prefs";
import { currentMe } from "@/lib/server/backend";
import { serverEnv } from "@/lib/server/env";
import { currentSite, onGate, requestNonce, savedTheme } from "@/lib/server/request";
import "./globals.css";

// italic too: headlines slant like the WHEELERSGATE lettering
const archivo = Archivo({
  subsets: ["latin", "latin-ext"],
  axes: ["wdth"],
  style: ["normal", "italic"],
  variable: "--font-archivo",
});
const notoSc = Noto_Sans_SC({ preload: false, variable: "--font-noto-sc" });

const ROBOTS = { index: false, follow: false };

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
  const choice = await savedTheme();
  // until someone picks, every site goes by the phone's light or dark setting
  const followPhone = choice === "system";
  const theme = followPhone ? defaultTheme(site) : choice;
  const locale = await getLocale();
  const { demoMode } = serverEnv();
  const gate = await onGate();
  const signedIn = (await currentMe(site)) !== null;

  return (
    <html
      lang={locale}
      className={`${themeClasses(theme, site)} ${archivo.variable} ${notoSc.variable}`}
      data-demo={demoMode ? "true" : undefined}
      suppressHydrationWarning
    >
      {followPhone && (
        <head>
          <script nonce={await requestNonce()} dangerouslySetInnerHTML={{ __html: FOLLOW_PHONE_THEME }} />
        </head>
      )}
      <body className="flex min-h-dvh flex-col bg-background text-foreground antialiased">
        <NextIntlClientProvider>
          <ThemeProvider initial={theme} choice={choice}>
            <QueryProvider>
              {demoMode && !gate && <DemoBanner />}
              <div className="flex flex-1 flex-col">{children}</div>
              {!gate && <SiteFooter languageMenu={!signedIn} narrow={site === "club"} />}
            </QueryProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
