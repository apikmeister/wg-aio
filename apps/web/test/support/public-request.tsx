import type { ComponentProps } from "react";
import { vi } from "vitest";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import zhCN from "@/messages/zh-CN.json";

// stand-ins for the Next.js modules a public page touches; each test file wires them up with vi.mock

export type Locale = "en" | "ms" | "zh-CN";
const MESSAGES = { en, ms, "zh-CN": zhCN };

// what the visitor's request carries
export const request = { locale: "en" as Locale, cookies: {} as Record<string, string>, path: "/" };

// the framework's data cache, kept for the life of a test
export const dataCache = new Map<string, unknown>();

export const router = { push: vi.fn(), replace: vi.fn(), refresh: vi.fn() };

export function resetRequest() {
  dataCache.clear();
  request.cookies = {};
  request.locale = "en";
  request.path = "/";
}

export const nextHeaders = () => ({
  headers: async () => ({
    get: (name: string) => ({ "x-wg-client-ip": "203.0.113.7", "x-wg-site": "root" })[name] ?? null,
  }),
  cookies: async () => ({
    get: (name: string) => (name in request.cookies ? { name, value: request.cookies[name] } : undefined),
    has: (name: string) => name in request.cookies,
  }),
});

export const nextIntlServer = (intl: typeof import("next-intl")) => ({
  getLocale: async () => request.locale,
  getTranslations: async (namespace?: string) =>
    intl.createTranslator({
      locale: request.locale,
      messages: MESSAGES[request.locale],
      ...(namespace ? { namespace: namespace as "public" } : {}),
    }),
});

// the root layout's provider takes the request's language, as next-intl's plugin would give it
export const nextIntl = (intl: typeof import("next-intl")) => ({
  ...intl,
  NextIntlClientProvider: ({ children, ...props }: ComponentProps<typeof intl.NextIntlClientProvider>) => (
    <intl.NextIntlClientProvider locale={request.locale} messages={MESSAGES[request.locale]} {...props}>
      {children}
    </intl.NextIntlClientProvider>
  ),
});

export const nextCache = () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[] = []) =>
    async (...args: A) => {
      const key = JSON.stringify([keyParts, args]);
      if (!dataCache.has(key)) dataCache.set(key, await fn(...args));
      return dataCache.get(key) as R;
    },
});

export const nextNavigation = () => ({
  useRouter: () => router,
  useSelectedLayoutSegments: () => [],
  usePathname: () => request.path,
  notFound: () => {
    throw new Error("not found");
  },
  redirect: () => {
    throw new Error("redirect");
  },
});

export const nextFonts = () => ({
  Archivo: () => ({ variable: "font-archivo" }),
  Noto_Sans_SC: () => ({ variable: "font-noto" }),
});
