import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { ThemeProvider } from "@/components/theme";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import zhCN from "@/messages/zh-CN.json";

const MESSAGES = { en, ms, "zh-CN": zhCN };

export function renderInApp(ui: ReactNode, locale: keyof typeof MESSAGES = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // a wrapper, so a rerender keeps the providers
  const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Kuala_Lumpur">
      <ThemeProvider initial="light">
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </ThemeProvider>
    </NextIntlClientProvider>
  );
  return render(ui, { wrapper });
}
