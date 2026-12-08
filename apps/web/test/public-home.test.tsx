// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { BRANCHES_BODY, LISTINGS_BODY, catalogueBody, clockAt } from "./support/public-site";
import { renderInApp } from "./support/render";

const request = vi.hoisted(() => ({ locale: "en" }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => ({ "x-wg-client-ip": "203.0.113.7" })[name] ?? null }),
  cookies: async () => ({ get: () => undefined, has: () => false }),
}));
vi.mock("next-intl/server", () => ({ getLocale: async () => request.locale }));

// the framework's data cache, kept for the life of a test
const dataCache = vi.hoisted(() => new Map<string, unknown>());
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>, keyParts: string[] = []) =>
    async (...args: A) => {
      const key = JSON.stringify([keyParts, args]);
      if (!dataCache.has(key)) dataCache.set(key, await fn(...args));
      return dataCache.get(key) as R;
    },
}));

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/" }));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  dataCache.clear();
  vi.clearAllMocks();
  setTestEnv({ BACKEND_URL: backend.url });
  backend.on("GET /api/public/catalogue", { status: 200, body: catalogueBody() });
  backend.on("GET /api/public/branches", { status: 200, body: BRANCHES_BODY });
  backend.on("GET /api/public/listings", { status: 200, body: LISTINGS_BODY });
  backend.on("GET /api/public/clock", { status: 200, body: clockAt("2026-12-12", "19:30") });
});

async function renderHome(locale: "en" | "ms" | "zh-CN" = "en") {
  request.locale = locale;
  const { default: PublicHomePage } = await import("@/app/root/(site)/page");
  return renderInApp(await PublicHomePage(), locale);
}

describe("the header and hero", () => {
  it("leads with WG's tagline, the three Branches and the two ways in", async () => {
    await renderHome();
    expect(screen.getByRole("heading", { level: 1, name: "Premium care for everyday cars" })).toBeTruthy();
    expect(screen.getByText("Kota Damansara, Cheras and Old Klang Road.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "See prices for my car" }).getAttribute("href")).toBe("#prices");
    expect(screen.getByRole("link", { name: "Cars for sale" }).getAttribute("href")).toBe("#showroom");
  });

  it("links the page's sections, and offers the language, the theme and Book", async () => {
    await renderHome();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Prices" }).getAttribute("href")).toBe("#prices");
    expect(within(nav).getByRole("link", { name: "Branches" }).getAttribute("href")).toBe("#branches");
    expect(within(nav).getByRole("link", { name: "Cars (Wheelersgate)" }).getAttribute("href")).toBe("#showroom");
    const header = screen.getByRole("banner");
    expect(within(header).getByRole("button", { name: /Language/ })).toBeTruthy();
    expect(within(header).getByRole("button", { name: "Switch to dark mode" })).toBeTruthy();

    fireEvent.click(within(header).getByRole("button", { name: "Book" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });

  it("opens WG Club through the same hand-off dialog", async () => {
    await renderHome();
    fireEvent.click(within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", { name: "WG Club" }));
    expect(await screen.findByRole("dialog", { name: "Continue in WG Club" })).toBeTruthy();
  });

  it("folds the nav into a menu on a phone", async () => {
    await renderHome();
    const toggle = screen.getByRole("button", { name: "Menu" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByRole("navigation", { name: "Menu" });
    expect(within(menu).getByRole("link", { name: "Branches" })).toBeTruthy();
    expect(within(menu).getByRole("button", { name: /Language/ })).toBeTruthy();

    fireEvent.click(within(menu).getByRole("link", { name: "Branches" }));
    expect(screen.queryByRole("navigation", { name: "Menu" })).toBeNull();
  });
});
