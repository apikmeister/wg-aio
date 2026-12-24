import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NextIntlClientProvider } from "next-intl";
import { ThemeProvider } from "@/components/theme";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import zhCN from "@/messages/zh-CN.json";

const MESSAGES = { en, ms, "zh-CN": zhCN };

function inApp(locale: keyof typeof MESSAGES) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // a wrapper, so a rerender keeps the providers
  return function InApp({ children }: { children: ReactNode }) {
    return (
      <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Asia/Kuala_Lumpur">
        <ThemeProvider initial="light">
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        </ThemeProvider>
      </NextIntlClientProvider>
    );
  };
}

export const renderInApp = (ui: ReactNode, locale: keyof typeof MESSAGES = "en") =>
  render(ui, { wrapper: inApp(locale) });

// puts the server's HTML on the page; calling what it returns lets the browser take over
export function renderOnServer(ui: ReactNode) {
  const App = inApp("en");
  const container = document.body.appendChild(document.createElement("div"));
  container.innerHTML = renderToString(<App>{ui}</App>);
  return (onMismatch: (error: unknown) => void) =>
    render(<App>{ui}</App>, { container, hydrate: true, onRecoverableError: onMismatch });
}
