// @vitest-environment jsdom
import type { ComponentProps, ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";
import { fireEvent, screen, within } from "@testing-library/react";
import { createTranslator } from "next-intl";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import ms from "@/messages/ms.json";
import zhCN from "@/messages/zh-CN.json";
import { sendBrowserCallsTo } from "./support/browser-setup";
import { setTestEnv } from "./support/env";
import { problemReply, startFakeBackend } from "./support/fake-backend";
import type { FakeBackend } from "./support/fake-backend";
import { LISTING, LISTINGS_BODY, termsBody } from "./support/public-site";
import { renderInApp } from "./support/render";

type Locale = "en" | "ms" | "zh-CN";
const MESSAGES = { en, ms, "zh-CN": zhCN };

const request = vi.hoisted(() => ({ locale: "en" as "en" | "ms" | "zh-CN", cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({
  headers: async () => ({
    get: (name: string) => ({ "x-wg-client-ip": "203.0.113.7", "x-wg-site": "root" })[name] ?? null,
  }),
  cookies: async () => ({
    get: (name: string) => (name in request.cookies ? { name, value: request.cookies[name] } : undefined),
    has: (name: string) => name in request.cookies,
  }),
}));
vi.mock("next-intl/server", () => ({
  getLocale: async () => request.locale,
  getTranslations: async (namespace?: string) =>
    createTranslator({
      locale: request.locale,
      messages: MESSAGES[request.locale],
      ...(namespace ? { namespace: namespace as "public" } : {}),
    }),
}));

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

vi.mock("next/font/google", () => ({
  Archivo: () => ({ variable: "font-archivo" }),
  Noto_Sans_SC: () => ({ variable: "font-noto" }),
}));
// the root layout's provider takes the request's language, as next-intl's plugin would give it
vi.mock("next-intl", async (original) => {
  const real = await original<typeof import("next-intl")>();
  return {
    ...real,
    NextIntlClientProvider: ({ children, ...props }: ComponentProps<typeof real.NextIntlClientProvider>) => (
      <real.NextIntlClientProvider locale={request.locale} messages={MESSAGES[request.locale]} {...props}>
        {children}
      </real.NextIntlClientProvider>
    ),
  };
});

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/",
  notFound: () => {
    throw new Error("not found");
  },
  redirect: () => {
    throw new Error("redirect");
  },
}));

let backend: FakeBackend;
beforeAll(async () => {
  backend = await startFakeBackend();
  sendBrowserCallsTo(backend.url);
  // HeroUI is slow to load the first time
  await import("@/app/root/(site)/(pages)/booking-terms/page");
}, 60_000);
afterAll(async () => {
  sendBrowserCallsTo(null);
  await backend.close();
});

beforeEach(() => {
  backend.reset();
  dataCache.clear();
  request.cookies = {};
  request.locale = "en";
  vi.clearAllMocks();
  setTestEnv({ BACKEND_URL: backend.url, DEMO_MODE: "true" });
  backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody() });
});

// the page as the server sends it, inside the root layout and the public pages' own
async function servedPage(page: () => Promise<ReactNode>) {
  const { default: RootLayout } = await import("@/app/layout");
  const { default: PagesLayout } = await import("@/app/root/(site)/(pages)/layout");
  const stream = await renderToReadableStream(
    await RootLayout({ children: await PagesLayout({ children: await page() }) }),
  );
  await stream.allReady;
  const doc = new DOMParser().parseFromString(await new Response(stream).text(), "text/html");
  return doc.body.textContent ?? "";
}

async function renderTerms(locale: Locale = "en") {
  request.locale = locale;
  const { default: BookingTermsPage } = await import("@/app/root/(site)/(pages)/booking-terms/page");
  return renderInApp(await BookingTermsPage(), locale);
}

describe("the Booking Terms page", () => {
  it("shows the version in force in the reader's language", async () => {
    await renderTerms();
    expect(screen.getByRole("heading", { level: 1, name: "Booking Terms" })).toBeTruthy();
    expect(screen.getByText("Version 2 · in force since 1 Dec 2026")).toBeTruthy();
    expect(
      screen.getByText("Your Deposit is refunded if you cancel or reschedule at least 24 hours before your slot."),
    ).toBeTruthy();
    expect(screen.getByText("An unpaid Deposit releases the slot after 15 minutes.")).toBeTruthy();
  });

  it("passes the visitor's Demo Mode access on and nothing else from their cookies", async () => {
    request.cookies = { "__Host-wg_access": "aaaaaaaaaaaaaaaaaaaaaaaa", "__Host-wg_session": "ssssssssssssssssssss" };
    await renderTerms();
    const [read] = backend.callsTo("GET /api/public/booking-terms");
    expect(read?.headers.cookie).toBe("__Host-wg_access=aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it.each([
    ["ms", "Terma Tempahan", "Versi 2 · berkuat kuasa sejak 1 Dis 2026", /^Deposit anda dipulangkan/],
    ["zh-CN", "预约条款", "第 2 版 · 自 2026年12月1日 起生效", /^如在预约时间至少 24 小时前取消或改期/],
  ] as const)("reads in %s", async (locale, title, version, body) => {
    await renderTerms(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(version)).toBeTruthy();
    expect(screen.getByText(body)).toBeTruthy();
  });

  it("falls back to English where the terms aren't written in the reader's language", async () => {
    backend.on("GET /api/public/booking-terms", { status: 200, body: termsBody({ "zh-CN": undefined }) });
    await renderTerms("zh-CN");
    expect(screen.getByText(/^Your Deposit is refunded/)).toBeTruthy();
  });

  it("says so when no Booking Terms are published yet", async () => {
    backend.on("GET /api/public/booking-terms", problemReply("not-found", 404));
    await renderTerms();
    expect(screen.getByText("No Booking Terms published yet")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the problem with its trace and a retry when the terms can't be read", async () => {
    backend.on("GET /api/public/booking-terms", problemReply("internal", 500));
    await renderTerms();
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    within(alert).getByRole("button", { name: "Try again" }).click();
    expect(router.refresh).toHaveBeenCalled();
  });

  it("carries the Demo banner and the credit line", async () => {
    const { default: BookingTermsPage } = await import("@/app/root/(site)/(pages)/booking-terms/page");
    const text = await servedPage(BookingTermsPage);
    expect(text).toContain("Version 2");
    expect(text).toContain(en.demo.banner);
    expect(text).toContain(en.footer.credit);
  });

  it("loads behind a skeleton shaped like the terms", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/booking-terms/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });
});

async function renderCredits(locale: Locale = "en") {
  request.locale = locale;
  const { default: CreditsPage } = await import("@/app/root/(site)/(pages)/credits/page");
  return renderInApp(<CreditsPage />, locale);
}

const credits = () =>
  within(screen.getByRole("list", { name: "Credits" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

describe("the Photo credits page", () => {
  it("credits the borrowed photos, and leaves the home page photo uncredited until there is one", async () => {
    await renderCredits();
    expect(screen.getByRole("heading", { level: 1, name: "Photo credits" })).toBeTruthy();
    expect(credits()).toEqual([
      "PhotosPhotos borrowed from WG Detailing's Instagram and website for this concept demo.",
      "Home page photoNone yet. The space stays empty until a real WG Detailing photo is chosen, and it's credited here.",
      "TypeArchivo and Noto Sans SC, under the SIL Open Font License.",
    ]);
    expect(screen.queryByRole("img")).toBeNull();
    expect(backend.calls).toHaveLength(0);
  });

  it.each([
    ["ms", "Kredit foto", "Foto dipinjam dari Instagram dan laman web WG Detailing untuk demo konsep ini."],
    ["zh-CN", "图片来源", "图片借自 WG Detailing 的 Instagram 和网站，仅用于本概念演示。"],
  ] as const)("reads in %s", async (locale, title, photos) => {
    await renderCredits(locale);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeTruthy();
    expect(screen.getByText(photos)).toBeTruthy();
  });

  it("carries the Demo banner and the credit line", async () => {
    const { default: CreditsPage } = await import("@/app/root/(site)/(pages)/credits/page");
    const text = await servedPage(async () => <CreditsPage />);
    expect(text).toContain("Photos borrowed from WG Detailing's Instagram");
    expect(text).toContain(en.demo.banner);
    expect(text).toContain(en.footer.credit);
  });

  it("loads behind a skeleton shaped like the list", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/credits/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });
});

// the backend's one-car read: published cars only, so a draft or unknown id is a 404
const listingsById = () =>
  backend.on("GET /api/public/listings/{id}", (call) => {
    const car = LISTINGS_BODY.listings.find((l) => call.path.endsWith(`/${l.id}`));
    return car ? { status: 200, body: car } : problemReply("not-found", 404);
  });

const listingRoute = async (id: string) => {
  const { default: ListingRoute } = await import("@/app/root/(site)/(pages)/cars/[id]/page");
  return ListingRoute({ params: Promise.resolve({ id }) });
};

async function renderListing(id: string, locale: Locale = "en") {
  request.locale = locale;
  return renderInApp(await listingRoute(id), locale);
}

const DRAFT = "0193b6c0-0000-7000-8000-000000008999";

describe("the Listing page", () => {
  beforeEach(listingsById);

  it("shows what the Listing drawer shows: status, title, photo, price, details and the Enquiry form", async () => {
    await renderListing(LISTING.c200);
    const main = screen.getByRole("main");
    expect(within(main).getByRole("heading", { level: 1, name: "2021 Mercedes-Benz C200 Avantgarde" })).toBeTruthy();
    expect(within(main).getByText("Available")).toBeTruthy();
    const photo = within(main).getByRole("img", { name: "2021 Mercedes-Benz C200 Avantgarde" });
    expect(photo.getAttribute("src")).toBe(
      `/api/public/listings/${LISTING.c200}/photos/0193b6c0-0000-7000-8000-000000008101`,
    );
    expect(within(main).getByText("RM 168,800")).toBeTruthy();
    expect(within(main).getByText("38,000 km")).toBeTruthy();
    expect(within(main).getByText("Sedan")).toBeTruthy();
    expect(within(main).getByText("Obsidian Black")).toBeTruthy();
    expect(within(main).getByText("Automatic")).toBeTruthy();
    expect(within(main).getByText("Buyers join WG Club with Points and a Ceramic Coating Voucher.")).toBeTruthy();
    expect(within(main).getByRole("form", { name: "Ask about this car" })).toBeTruthy();
    expect(within(main).queryByRole("link", { name: "Link to this car" })).toBeNull();
    expect(within(main).getByRole("link", { name: "Cars for sale" }).getAttribute("href")).toBe("/#showroom");
  });

  it("sends an Enquiry from the page, leaving the checks to the server", async () => {
    backend.on("POST /api/public/enquiries", { status: 201, body: { name: "Aisyah" } });
    await renderListing(LISTING.civic);
    const form = screen.getByRole("form", { name: "Ask about this car" });
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Aisyah" } });
    fireEvent.change(within(form).getByRole("textbox", { name: "Mobile number" }), {
      target: { value: "011-0000 1234" },
    });
    fireEvent.click(within(form).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Thanks, Aisyah. Wheelersgate Automotives will reply on WhatsApp.")).toBeTruthy();
    expect(backend.callsTo("POST /api/public/enquiries").map((c) => c.body)).toEqual([
      { listingId: LISTING.civic, name: "Aisyah", phone: "011-0000 1234", wantsTestDrive: false },
    ]);
  });

  it("has no Enquiry form for a sold car", async () => {
    await renderListing(LISTING.alphard);
    expect(screen.getByRole("heading", { level: 1, name: "2021 Toyota Alphard 2.5 SC" })).toBeTruthy();
    expect(screen.getByText("Sold")).toBeTruthy();
    expect(screen.queryByRole("form")).toBeNull();
  });

  it("is not found for a draft or unknown Listing", async () => {
    await expect(listingRoute(DRAFT)).rejects.toThrow("not found");
    expect(backend.callsTo("GET /api/public/listings/{id}")).toHaveLength(1);
  });

  it("is not found, without asking the backend, when the address isn't a Listing id", async () => {
    await expect(listingRoute("not-a-car")).rejects.toThrow("not found");
    expect(backend.calls).toHaveLength(0);
  });

  it("passes the visitor's Demo Mode access on and nothing else from their cookies", async () => {
    request.cookies = { "__Host-wg_access": "aaaaaaaaaaaaaaaaaaaaaaaa", "__Host-wg_session": "ssssssssssssssssssss" };
    await renderListing(LISTING.civic);
    const [read] = backend.callsTo("GET /api/public/listings/{id}");
    expect(read?.headers.cookie).toBe("__Host-wg_access=aaaaaaaaaaaaaaaaaaaaaaaa");
  });

  it("shows the problem with its trace and a retry when the car can't be read", async () => {
    backend.on("GET /api/public/listings/{id}", problemReply("internal", 500));
    await renderListing(LISTING.civic);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("Something went wrong on our side.")).toBeTruthy();
    expect(within(alert).getByText("Trace ID: trace-0000")).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it.each([
    ["ms", "Ada", "Pembeli menyertai WG Club dengan Mata dan Baucar Salutan Seramik."],
    ["zh-CN", "在售", "购车客户可加入 WG Club，获得积分和一张陶瓷镀膜券。"],
  ] as const)("reads in %s", async (locale, status, buyers) => {
    await renderListing(LISTING.civic, locale);
    expect(screen.getByRole("heading", { level: 1, name: "2022 Honda Civic 1.5 RS" })).toBeTruthy();
    expect(screen.getByText(status)).toBeTruthy();
    expect(screen.getByText(buyers)).toBeTruthy();
    expect(screen.getByRole("form", { name: MESSAGES[locale].public.showroom.ask })).toBeTruthy();
  });

  it("carries the Demo banner and the credit line", async () => {
    const text = await servedPage(() => listingRoute(LISTING.civic));
    expect(text).toContain("2022 Honda Civic 1.5 RS");
    expect(text).toContain(en.demo.banner);
    expect(text).toContain(en.footer.credit);
  });

  it("loads behind a skeleton shaped like the car", async () => {
    const { default: Loading } = await import("@/app/root/(site)/(pages)/cars/[id]/loading");
    renderInApp(<Loading />);
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  });
});
