// @vitest-environment jsdom
import { renderToReadableStream } from "react-dom/server";
import type { ReactNode } from "react";
import { createTranslator } from "next-intl";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import { setTestEnv } from "./support/env";

const request = vi.hoisted(() => ({ headers: new Map<string, string>() }));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => request.headers.get(name) ?? null }),
  cookies: async () => ({ get: () => undefined, has: () => false }),
}));
vi.mock("next/font/google", () => ({
  Archivo: () => ({ variable: "font-archivo" }),
  Noto_Sans_SC: () => ({ variable: "font-noto" }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, replace: () => {}, push: () => {} }),
  usePathname: () => "/",
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => "en",
  getTranslations: async (namespace?: string) =>
    createTranslator({ locale: "en", messages: en, ...(namespace ? { namespace: namespace as "gate" } : {}) }),
}));
vi.mock("next-intl", async (original) => {
  const real = await original<typeof import("next-intl")>();
  return {
    ...real,
    NextIntlClientProvider: ({ children }: { children: ReactNode }) => (
      <real.NextIntlClientProvider locale="en" messages={en}>
        {children}
      </real.NextIntlClientProvider>
    ),
  };
});

async function renderPage(gated: boolean) {
  const { default: RootLayout, generateMetadata } = await import("@/app/layout");
  const { default: GatePage } = await import("@/app/gate/page");
  const page = gated ? await GatePage({ searchParams: Promise.resolve({}) }) : <main>Home</main>;
  const stream = await renderToReadableStream(await RootLayout({ children: page }));
  await stream.allReady;
  const doc = new DOMParser().parseFromString(await new Response(stream).text(), "text/html");
  const meta = await generateMetadata();
  return { text: doc.body.textContent ?? "", meta };
}

// HeroUI is slow to load the first time
beforeAll(async () => {
  await import("@/app/layout");
  await import("@/app/gate/page");
}, 60_000);

beforeEach(() => {
  setTestEnv({ DEMO_MODE: "true" });
  request.headers = new Map([
    ["x-wg-site", "root"],
    ["x-wg-client-ip", "192.0.2.10"],
  ]);
});

describe("the gate page", () => {
  it("shows only the gate: no name, credit, banner or Demo Panel", async () => {
    request.headers.set("x-wg-gate", "1");
    const { text, meta } = await renderPage(true);
    expect(text).toContain("Private demo");
    for (const leak of ["WG", "Wheelersgate", "Fiqvis", en.demo.banner, en.footer.credit, en.demo.panelOpen]) {
      expect(text, leak).not.toContain(leak);
    }
    expect(JSON.stringify(meta.title)).not.toMatch(/WG|Wheelersgate/);
    expect(meta.icons).toBeUndefined();
    expect(meta.robots).toEqual({ index: false, follow: false });
  });

  it("fails to the error page, not the code form, when the access check couldn't reach the backend", async () => {
    request.headers.set("x-wg-gate", "unreachable");
    const { default: GatePage } = await import("@/app/gate/page");
    await expect(GatePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(/couldn't reach the backend/);
  });

  it("shows the banner, credit and Demo Panel once past the gate", async () => {
    const { text } = await renderPage(false);
    expect(text).toContain(en.demo.banner);
    expect(text).toContain("Fiqvis");
    expect(text).toContain(en.demo.panelOpen);
  });

  it("has no Demo Panel or banner with Demo Mode off", async () => {
    setTestEnv({ DEMO_MODE: "false" });
    const { text } = await renderPage(false);
    expect(text).not.toContain(en.demo.banner);
    expect(text).not.toContain(en.demo.panelOpen);
    expect(text).toContain("Fiqvis");
  });
});
